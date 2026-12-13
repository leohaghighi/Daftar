package main

import (
	"archive/zip"
	"bufio"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	repoOwner  = "leohaghighi"
	repoName   = "Daftar"
	repoZipURL = "https://github.com/" + repoOwner + "/" + repoName + "/archive/refs/heads/main.zip"
	cfAPIBase  = "https://api.cloudflare.com/client/v4"
	tokenURL   = "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D&accountId=*&zoneId=all&name=Daftar-Deployer"
)

type Deployment struct {
	Label      string `json:"label"`
	AccountID  string `json:"account_id"`
	APIToken   string `json:"api_token"`
	WorkerName string `json:"worker_name"`
	DBName     string `json:"db_name"`
	DBID       string `json:"db_id"`
	URL        string `json:"url"`
	UpdatedAt  string `json:"updated_at"`
}

type ConfigStore struct {
	Deployments []Deployment `json:"deployments"`
}

type RepoBundle struct {
	PublicFiles map[string][]byte // key: "/index.html", "/js/app.js", ...
	SrcFiles    map[string][]byte // key: "index.js", "db.js", ...
	Migrations  map[string]string // key: "0001_schema.sql", ...
}

var httpClient = &http.Client{Timeout: 60 * time.Second}
var stdinReader = bufio.NewReader(os.Stdin)

func main() {
	fmt.Println("==========================================")
	fmt.Println("   Daftar Cloudflare Deployer & Updater   ")
	fmt.Println("   Repo: github.com/" + repoOwner + "/" + repoName)
	fmt.Println("==========================================")

	cfgPath := configFilePath()
	cfg := loadConfig(cfgPath)

	for {
		fmt.Println("\nChoose an action:")
		fmt.Println("  1) Deploy New Panel (1 Worker + 1 D1 Database)")
		fmt.Println("  2) Update an Existing Panel")
		fmt.Println("  3) Update ALL Saved Panels")
		fmt.Println("  4) Discover Panels from Cloudflare Account")
		fmt.Println("  5) List Saved Panels")
		fmt.Println("  6) Exit")

		choice := prompt("\nEnter choice (1-6): ")
		switch choice {
		case "1":
			deployNew(&cfg, cfgPath)
		case "2":
			updateOne(&cfg, cfgPath)
		case "3":
			updateAll(&cfg, cfgPath)
		case "4":
			syncFromCloudflare(&cfg, cfgPath)
		case "5":
			listDeployments(&cfg)
		case "6":
			return
		default:
			fmt.Println("Invalid choice.")
		}
	}
}

func configFilePath() string {
	exe, err := os.Executable()
	if err != nil {
		return "daftar-deployments.json"
	}
	return filepath.Join(filepath.Dir(exe), "daftar-deployments.json")
}

func loadConfig(path string) ConfigStore {
	data, err := os.ReadFile(path)
	if err != nil {
		return ConfigStore{}
	}
	var cfg ConfigStore
	if err := json.Unmarshal(data, &cfg); err != nil {
		return ConfigStore{}
	}
	return cfg
}

func saveConfig(path string, cfg *ConfigStore) {
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		fmt.Println("Warning: failed to encode config:", err)
		return
	}
	if err := os.WriteFile(path, data, 0600); err != nil {
		fmt.Println("Warning: failed to save config:", err)
	}
}

func prompt(msg string) string {
	fmt.Print(msg)
	line, _ := stdinReader.ReadString('\n')
	return strings.TrimSpace(line)
}

func openBrowser(rawURL string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", rawURL)
	case "darwin":
		cmd = exec.Command("open", rawURL)
	default:
		cmd = exec.Command("xdg-open", rawURL)
	}
	_ = cmd.Start()
}

func getClipboardText() string {
	if runtime.GOOS != "windows" {
		return ""
	}
	cmd := exec.Command("powershell", "-NoProfile", "-Command", "Get-Clipboard")
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func acquireTokenAndAccount(cfg *ConfigStore) (string, string) {
	if len(cfg.Deployments) > 0 {
		last := cfg.Deployments[len(cfg.Deployments)-1]
		ans := strings.ToLower(prompt(fmt.Sprintf("Reuse last Cloudflare token & account (%s)? [Y/n]: ", last.AccountID)))
		if ans == "" || ans == "y" || ans == "yes" {
			if verifyToken(last.APIToken) {
				return last.APIToken, last.AccountID
			}
			fmt.Println("Saved token is no longer valid. Let's get a fresh one.")
		}
	}

	fmt.Println("\nHow would you like to provide your Cloudflare API Token?")
	fmt.Println("  1) Open Cloudflare in browser with all permissions pre-filled (Recommended)")
	fmt.Println("  2) Paste an existing API Token")
	mode := prompt("Select (1/2) [1]: ")

	var token string
	if mode == "" || mode == "1" {
		fmt.Println("\nOpening Cloudflare API Token page in your browser...")
		fmt.Println("Just click: Continue to summary -> Create Token -> Copy.")
		openBrowser(tokenURL)

		if runtime.GOOS == "windows" {
			fmt.Println("Waiting for you to copy the token (or paste it here and press Enter)...")
			token = waitForClipboardOrInput()
		} else {
			token = prompt("Paste your Cloudflare API Token here: ")
		}
	} else {
		token = prompt("Paste your Cloudflare API Token here: ")
	}

	token = strings.TrimSpace(token)
	if !verifyToken(token) {
		fmt.Println("Error: Cloudflare rejected that API Token.")
		return "", ""
	}
	fmt.Println("Token verified!")

	accounts, err := listAccounts(token)
	if err != nil || len(accounts) == 0 {
		fmt.Println("Could not auto-list accounts:", err)
		accID := prompt("Enter your Cloudflare Account ID: ")
		return token, accID
	}

	if len(accounts) == 1 {
		fmt.Printf("Using Cloudflare Account: %s (%s)\n", accounts[0].Name, accounts[0].ID)
		return token, accounts[0].ID
	}

	fmt.Println("\nSelect Cloudflare Account:")
	for i, a := range accounts {
		fmt.Printf("  %d) %s (%s)\n", i+1, a.Name, a.ID)
	}
	idxStr := prompt("Account number: ")
	idx, err := strconv.Atoi(idxStr)
	if err != nil || idx < 1 || idx > len(accounts) {
		fmt.Println("Invalid selection.")
		return "", ""
	}
	return token, accounts[idx-1].ID
}

func waitForClipboardOrInput() string {
	initial := getClipboardText()
	inputCh := make(chan string, 1)
	go func() {
		line, _ := stdinReader.ReadString('\n')
		inputCh <- strings.TrimSpace(line)
	}()

	ticker := time.NewTicker(900 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case typed := <-inputCh:
			if typed != "" {
				return typed
			}
			// User pressed Enter; check clipboard immediately
			if cur := getClipboardText(); len(cur) >= 30 && !strings.ContainsAny(cur, " \t\r\n") {
				return cur
			}
		case <-ticker.C:
			cur := getClipboardText()
			if cur != "" && cur != initial && len(cur) >= 30 && !strings.ContainsAny(cur, " \t\r\n") {
				if verifyToken(cur) {
					fmt.Println("Detected valid API Token from clipboard!")
					return cur
				}
				initial = cur
			}
		}
	}
}

func deployNew(cfg *ConfigStore, cfgPath string) {
	token, accID := acquireTokenAndAccount(cfg)
	if token == "" || accID == "" {
		return
	}

	rawSlug := strings.ToLower(prompt("\nEnter a short name for this user/panel (e.g. ali or workshop1): "))
	rawSlug = sanitizeSlug(rawSlug)
	if rawSlug == "" {
		fmt.Println("Invalid name.")
		return
	}
	defaultWorker := "daftar-" + rawSlug
	if strings.HasPrefix(rawSlug, "daftar-") {
		defaultWorker = rawSlug
	}
	workerName := prompt(fmt.Sprintf("Worker name [%s]: ", defaultWorker))
	if workerName == "" {
		workerName = defaultWorker
	}
	workerName = sanitizeSlug(workerName)

	defaultDB := workerName + "-db"
	dbName := prompt(fmt.Sprintf("D1 database name [%s]: ", defaultDB))
	if dbName == "" {
		dbName = defaultDB
	}
	dbName = sanitizeSlug(dbName)

	setupCode := prompt("One-time SETUP_CODE for PWA registration (leave empty to auto-generate): ")
	if setupCode == "" {
		setupCode = randomCode(8)
	}

	fmt.Println("\n[1/6] Downloading latest Daftar from GitHub...")
	bundle, err := downloadRepoBundle()
	if err != nil {
		fmt.Println("Failed to download repo:", err)
		return
	}
	fmt.Printf("      Downloaded %d static files, %d worker modules, %d migrations.\n",
		len(bundle.PublicFiles), len(bundle.SrcFiles), len(bundle.Migrations))

	fmt.Printf("[2/6] Provisioning D1 database '%s'...\n", dbName)
	dbID, err := ensureD1Database(token, accID, dbName)
	if err != nil {
		fmt.Println("Failed to create/find D1 database:", err)
		return
	}
	fmt.Printf("      D1 ID: %s\n", dbID)

	fmt.Println("[3/6] Applying SQL migrations...")
	if err := applyMigrations(token, accID, dbID, bundle.Migrations); err != nil {
		fmt.Println("Failed to apply migrations:", err)
		return
	}

	fmt.Println("[4/6] Uploading static PWA assets...")
	assetsJWT, err := uploadAssets(token, accID, workerName, bundle.PublicFiles)
	if err != nil {
		fmt.Println("Failed to upload assets:", err)
		return
	}

	fmt.Printf("[5/6] Deploying Worker '%s'...\n", workerName)
	if err := deployWorkerScript(token, accID, workerName, dbID, assetsJWT, bundle.SrcFiles); err != nil {
		fmt.Println("Failed to deploy worker:", err)
		return
	}

	fmt.Println("[6/6] Configuring cron trigger, SETUP_CODE, and workers.dev URL...")
	if err := setCronTrigger(token, accID, workerName); err != nil {
		fmt.Println("Warning: failed to set cron trigger:", err)
	}
	if err := setWorkerSecret(token, accID, workerName, "SETUP_CODE", setupCode); err != nil {
		fmt.Println("Warning: failed to set SETUP_CODE secret:", err)
	}
	_ = enableWorkersDev(token, accID, workerName)

	sub := getAccountSubdomain(token, accID)
	liveURL := fmt.Sprintf("https://%s.%s.workers.dev", workerName, sub)
	if sub == "" {
		liveURL = fmt.Sprintf("https://%s.<your-subdomain>.workers.dev", workerName)
	}

	dep := Deployment{
		Label:      rawSlug,
		AccountID:  accID,
		APIToken:   token,
		WorkerName: workerName,
		DBName:     dbName,
		DBID:       dbID,
		URL:        liveURL,
		UpdatedAt:  time.Now().Format(time.RFC3339),
	}
	upsertDeployment(cfg, dep)
	saveConfig(cfgPath, cfg)

	fmt.Println("\n==========================================")
	fmt.Println("   DEPLOYMENT COMPLETE!")
	fmt.Println("   URL:        ", liveURL)
	fmt.Println("   SETUP_CODE: ", setupCode)
	fmt.Println("==========================================")
	fmt.Println("Open the URL, enter the SETUP_CODE, and create the username & password in the PWA.")

	if sub != "" {
		openNow := strings.ToLower(prompt("Open panel in browser now to finish setup? [Y/n]: "))
		if openNow == "" || openNow == "y" || openNow == "yes" {
			openBrowser(liveURL)
		}
	}
}

func updateOne(cfg *ConfigStore, cfgPath string) {
	if len(cfg.Deployments) == 0 {
		ans := strings.ToLower(prompt("No saved panels. Scan your Cloudflare account for deployed panels? [Y/n]: "))
		if ans == "" || ans == "y" || ans == "yes" {
			if !syncFromCloudflare(cfg, cfgPath) || len(cfg.Deployments) == 0 {
				return
			}
		} else {
			return
		}
	}
	listDeployments(cfg)
	fmt.Println("  0) Scan Cloudflare account for more panels")
	idxStr := prompt("Enter panel number to update: ")
	if idxStr == "0" {
		if !syncFromCloudflare(cfg, cfgPath) || len(cfg.Deployments) == 0 {
			return
		}
		listDeployments(cfg)
		idxStr = prompt("Enter panel number to update: ")
	}
	idx, err := strconv.Atoi(idxStr)
	if err != nil || idx < 1 || idx > len(cfg.Deployments) {
		fmt.Println("Invalid selection.")
		return
	}

	fmt.Println("\nDownloading latest Daftar from GitHub...")
	bundle, err := downloadRepoBundle()
	if err != nil {
		fmt.Println("Failed to download repo:", err)
		return
	}

	dep := &cfg.Deployments[idx-1]
	if err := runUpdate(dep, bundle); err != nil {
		fmt.Printf("Update failed for %s: %v\n", dep.WorkerName, err)
		return
	}
	dep.UpdatedAt = time.Now().Format(time.RFC3339)
	saveConfig(cfgPath, cfg)
	fmt.Printf("Updated %s successfully!\n", dep.WorkerName)
}

func updateAll(cfg *ConfigStore, cfgPath string) {
	if len(cfg.Deployments) == 0 {
		ans := strings.ToLower(prompt("No saved panels. Scan your Cloudflare account for deployed panels? [Y/n]: "))
		if ans == "" || ans == "y" || ans == "yes" {
			if !syncFromCloudflare(cfg, cfgPath) || len(cfg.Deployments) == 0 {
				return
			}
		} else {
			return
		}
	}
	fmt.Printf("\nDownloading latest Daftar from GitHub to update %d panel(s)...\n", len(cfg.Deployments))
	bundle, err := downloadRepoBundle()
	if err != nil {
		fmt.Println("Failed to download repo:", err)
		return
	}

	for i := range cfg.Deployments {
		dep := &cfg.Deployments[i]
		fmt.Printf("\n--- Updating [%d/%d] %s ---\n", i+1, len(cfg.Deployments), dep.WorkerName)
		if err := runUpdate(dep, bundle); err != nil {
			fmt.Printf("FAILED %s: %v\n", dep.WorkerName, err)
			continue
		}
		dep.UpdatedAt = time.Now().Format(time.RFC3339)
		fmt.Printf("OK: %s\n", dep.URL)
	}
	saveConfig(cfgPath, cfg)
}

func runUpdate(dep *Deployment, bundle *RepoBundle) error {
	if !verifyToken(dep.APIToken) {
		return fmt.Errorf("saved API token is invalid or expired")
	}
	fmt.Println("  Applying any new SQL migrations...")
	if err := applyMigrations(dep.APIToken, dep.AccountID, dep.DBID, bundle.Migrations); err != nil {
		return err
	}
	fmt.Println("  Uploading static assets...")
	assetsJWT, err := uploadAssets(dep.APIToken, dep.AccountID, dep.WorkerName, bundle.PublicFiles)
	if err != nil {
		return err
	}
	fmt.Println("  Deploying Worker script...")
	if err := deployWorkerScript(dep.APIToken, dep.AccountID, dep.WorkerName, dep.DBID, assetsJWT, bundle.SrcFiles); err != nil {
		return err
	}
	_ = setCronTrigger(dep.APIToken, dep.AccountID, dep.WorkerName)
	return nil
}

func listDeployments(cfg *ConfigStore) {
	if len(cfg.Deployments) == 0 {
		fmt.Println("\nNo saved panels yet.")
		return
	}
	fmt.Println("\nSaved Panels:")
	for i, d := range cfg.Deployments {
		fmt.Printf("  %d) %s | Worker: %s | DB: %s | URL: %s\n", i+1, d.Label, d.WorkerName, d.DBName, d.URL)
	}
}

func syncFromCloudflare(cfg *ConfigStore, cfgPath string) bool {
	token, accID := acquireTokenAndAccount(cfg)
	if token == "" || accID == "" {
		return false
	}
	fmt.Println("\nScanning Cloudflare account for deployed Daftar panels...")
	found, err := discoverCloudflarePanels(token, accID)
	if err != nil {
		fmt.Println("Failed to scan Cloudflare:", err)
		return false
	}
	if len(found) == 0 {
		fmt.Println("No Daftar panels (Workers with DB + ASSETS bindings) found on this account.")
		return false
	}
	added := 0
	for _, dep := range found {
		exists := false
		for _, ex := range cfg.Deployments {
			if ex.AccountID == dep.AccountID && ex.WorkerName == dep.WorkerName {
				exists = true
				break
			}
		}
		upsertDeployment(cfg, dep)
		if !exists {
			added++
		}
	}
	saveConfig(cfgPath, cfg)
	fmt.Printf("Found %d panel(s) on Cloudflare (%d newly saved).\n", len(found), added)
	for i, d := range found {
		fmt.Printf("  %d) %s | DB: %s | URL: %s\n", i+1, d.WorkerName, d.DBName, d.URL)
	}
	return true
}

func discoverCloudflarePanels(token, accID string) ([]Deployment, error) {
	res, err := cfRequest("GET", "/accounts/"+accID+"/workers/scripts", token, nil, "")
	if err != nil {
		return nil, err
	}
	var scripts []struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(res, &scripts); err != nil {
		return nil, err
	}

	dbNameByID := make(map[string]string)
	if d1Res, err := cfRequest("GET", "/accounts/"+accID+"/d1/database?per_page=100", token, nil, ""); err == nil {
		var dbs []d1Database
		if json.Unmarshal(d1Res, &dbs) == nil {
			for _, d := range dbs {
				if d.UUID != "" {
					dbNameByID[d.UUID] = d.Name
				}
			}
		}
	}

	sub := getAccountSubdomain(token, accID)
	var out []Deployment
	for _, sc := range scripts {
		if sc.ID == "" {
			continue
		}
		sRes, err := cfRequest("GET", "/accounts/"+accID+"/workers/scripts/"+sc.ID+"/settings", token, nil, "")
		if err != nil {
			continue
		}
		var settings struct {
			Bindings []struct {
				Type string `json:"type"`
				Name string `json:"name"`
				ID   string `json:"id"`
			} `json:"bindings"`
		}
		if json.Unmarshal(sRes, &settings) != nil {
			continue
		}
		var dbID string
		var hasAssets bool
		for _, b := range settings.Bindings {
			if b.Type == "d1" && b.Name == "DB" && b.ID != "" {
				dbID = b.ID
			}
			if b.Type == "assets" && b.Name == "ASSETS" {
				hasAssets = true
			}
		}
		if dbID == "" || !hasAssets {
			continue
		}
		liveURL := fmt.Sprintf("https://%s.<your-subdomain>.workers.dev", sc.ID)
		if sub != "" {
			liveURL = fmt.Sprintf("https://%s.%s.workers.dev", sc.ID, sub)
		}
		dbName := dbNameByID[dbID]
		if dbName == "" {
			dbName = dbID
		}
		out = append(out, Deployment{
			Label:      strings.TrimPrefix(sc.ID, "daftar-"),
			AccountID:  accID,
			APIToken:   token,
			WorkerName: sc.ID,
			DBName:     dbName,
			DBID:       dbID,
			URL:        liveURL,
			UpdatedAt:  time.Now().Format(time.RFC3339),
		})
	}
	return out, nil
}

func upsertDeployment(cfg *ConfigStore, dep Deployment) {
	for i, existing := range cfg.Deployments {
		if existing.AccountID == dep.AccountID && existing.WorkerName == dep.WorkerName {
			cfg.Deployments[i] = dep
			return
		}
	}
	cfg.Deployments = append(cfg.Deployments, dep)
}

func sanitizeSlug(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(s)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' {
			b.WriteRune(r)
		} else if r == '_' || r == ' ' {
			b.WriteRune('-')
		}
	}
	return strings.Trim(b.String(), "-")
}

func randomCode(n int) string {
	const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, n)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = chars[int(b[i])%len(chars)]
	}
	return string(b)
}

// ---- GitHub Download & Zip Extraction ----

func downloadRepoBundle() (*RepoBundle, error) {
	resp, err := httpClient.Get(repoZipURL)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d downloading %s", resp.StatusCode, repoZipURL)
	}
	zipBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		return nil, err
	}

	bundle := &RepoBundle{
		PublicFiles: make(map[string][]byte),
		SrcFiles:    make(map[string][]byte),
		Migrations:  make(map[string]string),
	}

	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		// Strip top-level folder (e.g. "Daftar-main/")
		idx := strings.Index(f.Name, "/")
		if idx < 0 {
			continue
		}
		rel := f.Name[idx+1:]

		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		content, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			return nil, err
		}

		if strings.HasPrefix(rel, "public/") {
			assetPath := "/" + strings.TrimPrefix(rel, "public/")
			bundle.PublicFiles[assetPath] = content
			if rel == "public/js/jalali.js" {
				bundle.SrcFiles[rel] = content
			}
		} else if strings.HasPrefix(rel, "src/") && strings.HasSuffix(rel, ".js") {
			bundle.SrcFiles[rel] = content
		} else if strings.HasPrefix(rel, "migrations/") && strings.HasSuffix(rel, ".sql") {
			migName := strings.TrimPrefix(rel, "migrations/")
			bundle.Migrations[migName] = string(content)
		}
	}

	if len(bundle.SrcFiles) == 0 || len(bundle.PublicFiles) == 0 {
		return nil, fmt.Errorf("downloaded zip is missing src/ or public/")
	}
	return bundle, nil
}

// ---- Cloudflare API Helpers ----

type cfEnvelope struct {
	Success bool            `json:"success"`
	Errors  []cfError       `json:"errors"`
	Result  json.RawMessage `json:"result"`
}

type cfError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func cfRequest(method, path, token string, body io.Reader, contentType string) (json.RawMessage, error) {
	req, err := http.NewRequest(method, cfAPIBase+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	var env cfEnvelope
	if err := json.Unmarshal(raw, &env); err != nil {
		return nil, fmt.Errorf("HTTP %d: %s", resp.StatusCode, string(raw))
	}
	if !env.Success {
		if len(env.Errors) > 0 {
			return nil, fmt.Errorf("CF error %d: %s", env.Errors[0].Code, env.Errors[0].Message)
		}
		return nil, fmt.Errorf("CF API returned success=false (HTTP %d)", resp.StatusCode)
	}
	return env.Result, nil
}

func verifyToken(token string) bool {
	if token == "" {
		return false
	}
	_, err := cfRequest("GET", "/user/tokens/verify", token, nil, "")
	return err == nil
}

type cfAccount struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func listAccounts(token string) ([]cfAccount, error) {
	res, err := cfRequest("GET", "/accounts?per_page=50", token, nil, "")
	if err != nil {
		return nil, err
	}
	var list []cfAccount
	if err := json.Unmarshal(res, &list); err != nil {
		return nil, err
	}
	return list, nil
}

type d1Database struct {
	UUID string `json:"uuid"`
	Name string `json:"name"`
}

func ensureD1Database(token, accID, dbName string) (string, error) {
	res, err := cfRequest("GET", "/accounts/"+accID+"/d1/database?name="+url.QueryEscape(dbName), token, nil, "")
	if err == nil {
		var list []d1Database
		if json.Unmarshal(res, &list) == nil {
			for _, d := range list {
				if d.Name == dbName && d.UUID != "" {
					return d.UUID, nil
				}
			}
		}
	}

	payload, _ := json.Marshal(map[string]string{"name": dbName})
	res, err = cfRequest("POST", "/accounts/"+accID+"/d1/database", token, bytes.NewReader(payload), "application/json")
	if err != nil {
		return "", err
	}
	var created d1Database
	if err := json.Unmarshal(res, &created); err != nil {
		return "", err
	}
	if created.UUID == "" {
		return "", fmt.Errorf("created D1 database has empty UUID")
	}
	return created.UUID, nil
}

func d1Query(token, accID, dbID, sql string, params []any) (json.RawMessage, error) {
	bodyMap := map[string]any{"sql": sql}
	if len(params) > 0 {
		bodyMap["params"] = params
	}
	payload, _ := json.Marshal(bodyMap)
	return cfRequest("POST", "/accounts/"+accID+"/d1/database/"+dbID+"/query", token, bytes.NewReader(payload), "application/json")
}

func applyMigrations(token, accID, dbID string, migrations map[string]string) error {
	_, err := d1Query(token, accID, dbID,
		"CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);",
		nil)
	if err != nil {
		return err
	}

	res, err := d1Query(token, accID, dbID, "SELECT name FROM d1_migrations;", nil)
	if err != nil {
		return err
	}
	applied := make(map[string]bool)
	var qr []struct {
		Results []struct {
			Name string `json:"name"`
		} `json:"results"`
	}
	if json.Unmarshal(res, &qr) == nil && len(qr) > 0 {
		for _, r := range qr[0].Results {
			applied[r.Name] = true
		}
	}

	names := make([]string, 0, len(migrations))
	for k := range migrations {
		names = append(names, k)
	}
	sort.Strings(names)

	for _, name := range names {
		if applied[name] {
			continue
		}
		fmt.Printf("      Running migration %s...\n", name)
		for _, stmt := range splitSQLStatements(migrations[name]) {
			if _, err := d1Query(token, accID, dbID, stmt+";", nil); err != nil {
				lowerErr := strings.ToLower(err.Error())
				lowerStmt := strings.ToLower(strings.TrimSpace(stmt))
				if strings.HasPrefix(lowerStmt, "alter table") && strings.Contains(lowerErr, "duplicate column name") {
					fmt.Printf("      Skipping already-present column in %s.\n", name)
					continue
				}
				return fmt.Errorf("migration %s failed: %w", name, err)
			}
		}
		if _, err := d1Query(token, accID, dbID, "INSERT INTO d1_migrations (name) VALUES (?);", []any{name}); err != nil {
			return fmt.Errorf("recording migration %s failed: %w", name, err)
		}
	}
	return nil
}

func splitSQLStatements(sqlText string) []string {
	var cleaned strings.Builder
	for _, line := range strings.Split(sqlText, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "--") {
			continue
		}
		cleaned.WriteString(line)
		cleaned.WriteByte('\n')
	}
	var stmts []string
	for _, part := range strings.Split(cleaned.String(), ";") {
		s := strings.TrimSpace(part)
		if s != "" {
			stmts = append(stmts, s)
		}
	}
	return stmts
}

func assetMimeType(assetPath string) string {
	switch strings.ToLower(filepath.Ext(assetPath)) {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js", ".mjs":
		return "application/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".json":
		return "application/json; charset=utf-8"
	case ".webmanifest":
		return "application/manifest+json; charset=utf-8"
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".svg":
		return "image/svg+xml"
	case ".woff2":
		return "font/woff2"
	case ".txt":
		return "text/plain; charset=utf-8"
	default:
		return "application/octet-stream"
	}
}

func uploadAssets(token, accID, workerName string, files map[string][]byte) (string, error) {
	type manifestEntry struct {
		Hash string `json:"hash"`
		Size int    `json:"size"`
	}
	type assetItem struct {
		data []byte
		mime string
	}
	manifest := make(map[string]manifestEntry, len(files))
	byHash := make(map[string]assetItem, len(files))

	for path, content := range files {
		mime := assetMimeType(path)
		h := sha256.New()
		h.Write(content)
		h.Write([]byte{0})
		h.Write([]byte(mime))
		hash := hex.EncodeToString(h.Sum(nil))[:32]
		manifest[path] = manifestEntry{Hash: hash, Size: len(content)}
		byHash[hash] = assetItem{data: content, mime: mime}
	}

	reqBody, _ := json.Marshal(map[string]any{"manifest": manifest})
	res, err := cfRequest("POST", "/accounts/"+accID+"/workers/scripts/"+workerName+"/assets-upload-session",
		token, bytes.NewReader(reqBody), "application/json")
	if err != nil {
		return "", err
	}

	var session struct {
		JWT     string     `json:"jwt"`
		Buckets [][]string `json:"buckets"`
	}
	if err := json.Unmarshal(res, &session); err != nil {
		return "", err
	}

	completionJWT := session.JWT
	for _, bucket := range session.Buckets {
		var bBuf bytes.Buffer
		bmw := multipart.NewWriter(&bBuf)
		for _, h := range bucket {
			item := byHash[h]
			hdr := make(textproto.MIMEHeader)
			hdr.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"; filename="%s"`, h, h))
			hdr.Set("Content-Type", item.mime)
			part, err := bmw.CreatePart(hdr)
			if err != nil {
				return "", err
			}
			if _, err := part.Write([]byte(base64.StdEncoding.EncodeToString(item.data))); err != nil {
				return "", err
			}
		}
		if err := bmw.Close(); err != nil {
			return "", err
		}
		// Asset bucket upload uses the short-lived session JWT as Bearer token
		bRes, err := cfRequest("POST", "/accounts/"+accID+"/workers/assets/upload?base64=true",
			session.JWT, &bBuf, bmw.FormDataContentType())
		if err != nil {
			return "", err
		}
		var uploadResp struct {
			JWT string `json:"jwt"`
		}
		if json.Unmarshal(bRes, &uploadResp) == nil && uploadResp.JWT != "" {
			completionJWT = uploadResp.JWT
		}
	}
	return completionJWT, nil
}

func deployWorkerScript(token, accID, workerName, dbID, assetsJWT string, srcFiles map[string][]byte) error {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)

	metadata := map[string]any{
		"main_module":        "src/index.js",
		"compatibility_date": "2026-10-01",
		"bindings": []map[string]any{
			{"type": "d1", "name": "DB", "id": dbID},
			{"type": "assets", "name": "ASSETS"},
		},
		"assets": map[string]any{
			"jwt": assetsJWT,
			"config": map[string]any{
				"run_worker_first": []string{"/api/*"},
			},
		},
		"observability": map[string]any{"enabled": true},
	}
	metaBytes, _ := json.Marshal(metadata)

	metaHeader := make(textproto.MIMEHeader)
	metaHeader.Set("Content-Disposition", `form-data; name="metadata"`)
	metaHeader.Set("Content-Type", "application/json")
	part, err := mw.CreatePart(metaHeader)
	if err != nil {
		return err
	}
	if _, err := part.Write(metaBytes); err != nil {
		return err
	}

	modNames := make([]string, 0, len(srcFiles))
	for k := range srcFiles {
		modNames = append(modNames, k)
	}
	sort.Strings(modNames)

	for _, name := range modNames {
		h := make(textproto.MIMEHeader)
		h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"; filename="%s"`, name, name))
		h.Set("Content-Type", "application/javascript+module")
		p, err := mw.CreatePart(h)
		if err != nil {
			return err
		}
		if _, err := p.Write(srcFiles[name]); err != nil {
			return err
		}
	}

	if err := mw.Close(); err != nil {
		return err
	}

	_, err = cfRequest("PUT", "/accounts/"+accID+"/workers/scripts/"+workerName,
		token, &body, mw.FormDataContentType())
	return err
}

func setCronTrigger(token, accID, workerName string) error {
	payload, _ := json.Marshal([]map[string]string{{"cron": "0 0,12 * * *"}})
	_, err := cfRequest("PUT", "/accounts/"+accID+"/workers/scripts/"+workerName+"/schedules",
		token, bytes.NewReader(payload), "application/json")
	return err
}

func setWorkerSecret(token, accID, workerName, name, text string) error {
	payload, _ := json.Marshal(map[string]string{
		"name": name,
		"text": text,
		"type": "secret_text",
	})
	_, err := cfRequest("PUT", "/accounts/"+accID+"/workers/scripts/"+workerName+"/secrets",
		token, bytes.NewReader(payload), "application/json")
	return err
}

func enableWorkersDev(token, accID, workerName string) error {
	payload, _ := json.Marshal(map[string]bool{"enabled": true})
	_, err := cfRequest("POST", "/accounts/"+accID+"/workers/scripts/"+workerName+"/subdomain",
		token, bytes.NewReader(payload), "application/json")
	return err
}

func getAccountSubdomain(token, accID string) string {
	res, err := cfRequest("GET", "/accounts/"+accID+"/workers/subdomain", token, nil, "")
	if err != nil {
		return ""
	}
	var out struct {
		Subdomain string `json:"subdomain"`
	}
	if json.Unmarshal(res, &out) == nil {
		return out.Subdomain
	}
	return ""
}
