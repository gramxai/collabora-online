package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const docxContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

var (
	docxPattern     = regexp.MustCompile(`(?i)\.docx$`)
	discoveryAction = regexp.MustCompile(`(?i)<action[^>]*(?:ext="docx"[^>]*name="edit"|name="edit"[^>]*ext="docx")[^>]*urlsrc="([^"]+)"`)
)

type Config struct {
	Port                 int
	CollaboraPublicURL   string
	CollaboraInternalURL string
	WOPIHostURL          string
	WOPIPublicURL        string
	AIAPIURL             string
	AIAPIKey             string
	AIModel              string
	DocsDir              string
	SamplesDir           string
	PublicDir            string
	DefaultFile          string
	UserCount            int
	MaxFileSize          int64
	BrandingCacheBust    string
	CORSOrigin           string
}

type User struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	ShortName   string `json:"shortName"`
	AccessToken string `json:"accessToken"`
	Color       string `json:"color"`
}

type Document struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	Source    string  `json:"source"`
	SizeBytes int64   `json:"sizeBytes"`
	SizeLabel string  `json:"sizeLabel"`
	MtimeMS   float64 `json:"mtimeMs"`
}

type resolvedDocument struct {
	Document
	Path    string
	ModTime time.Time
}

type app struct {
	config     Config
	client     *http.Client
	users      []User
	fileLocks  sync.Map
	static     http.Handler
	staticRoot string
}

func main() {
	config, err := configFromEnvironment()
	if err != nil {
		log.Fatal(err)
	}
	handler, err := NewHandler(config)
	if err != nil {
		log.Fatal(err)
	}

	server := &http.Server{
		Addr:              fmt.Sprintf("0.0.0.0:%d", config.Port),
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	errs := make(chan error, 1)
	go func() {
		log.Printf("[wopi-demo-go] http://%s", server.Addr)
		log.Printf("[wopi-demo-go] Collabora public: %s", config.CollaboraPublicURL)
		log.Printf("[wopi-demo-go] WOPI (from Collabora): %s", config.WOPIHostURL)
		log.Printf("[wopi-demo-go] docs dir: %s", config.DocsDir)
		errs <- server.ListenAndServe()
	}()

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGINT, syscall.SIGTERM)
	select {
	case sig := <-signals:
		log.Printf("[wopi-demo-go] shutting down after %s", sig)
	case err := <-errs:
		if !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := server.Shutdown(ctx); err != nil {
		log.Printf("[wopi-demo-go] shutdown: %v", err)
	}
}

func configFromEnvironment() (Config, error) {
	port, err := envInt("PORT", 3200)
	if err != nil {
		return Config{}, err
	}
	userCount, err := envInt("WOPI_USER_COUNT", 10)
	if err != nil {
		return Config{}, err
	}
	maxFileSize, err := envInt64("WOPI_MAX_FILE_SIZE", 100*1024*1024)
	if err != nil {
		return Config{}, err
	}
	cwd, err := os.Getwd()
	if err != nil {
		return Config{}, err
	}
	return normalizeConfig(Config{
		Port:                 port,
		CollaboraPublicURL:   env("COLLABORA_PUBLIC_URL", "http://localhost:19980"),
		CollaboraInternalURL: env("COLLABORA_INTERNAL_URL", "http://collabora:9980"),
		WOPIHostURL:          env("WOPI_HOST_URL", fmt.Sprintf("http://wopi-demo-go:%d", port)),
		WOPIPublicURL:        env("WOPI_PUBLIC_URL", fmt.Sprintf("http://localhost:%d", port)),
		AIAPIURL:             os.Getenv("AI_API_URL"),
		AIAPIKey:             os.Getenv("AI_API_KEY"),
		AIModel:              env("AI_MODEL", "gpt-4o-mini"),
		DocsDir:              env("WOPI_DOCS_DIR", filepath.Join(cwd, "..", "test-docs")),
		SamplesDir:           env("WOPI_SAMPLES_DIR", filepath.Join(cwd, "..", "wopi-demo", "samples")),
		PublicDir:            env("WOPI_PUBLIC_DIR", filepath.Join(cwd, "..", "wopi-demo", "public")),
		DefaultFile:          env("WOPI_SAMPLE", "lease-agreement.docx"),
		UserCount:            userCount,
		MaxFileSize:          maxFileSize,
		BrandingCacheBust:    env("BRANDING_CACHE_BUST", "poc45"),
		CORSOrigin:           env("CORS_ORIGIN", "*"),
	})
}

func normalizeConfig(config Config) (Config, error) {
	if config.Port == 0 {
		config.Port = 3200
	}
	if config.UserCount == 0 {
		config.UserCount = 10
	}
	config.UserCount = min(20, max(1, config.UserCount))
	if config.MaxFileSize == 0 {
		config.MaxFileSize = 100 * 1024 * 1024
	}
	if config.MaxFileSize < 1 {
		return Config{}, errors.New("WOPI_MAX_FILE_SIZE must be positive")
	}
	if config.DefaultFile == "" {
		config.DefaultFile = "lease-agreement.docx"
	}
	if config.AIModel == "" {
		config.AIModel = "gpt-4o-mini"
	}
	if config.BrandingCacheBust == "" {
		config.BrandingCacheBust = "poc45"
	}
	if config.CORSOrigin == "" {
		config.CORSOrigin = "*"
	}
	config.CollaboraPublicURL = strings.TrimRight(config.CollaboraPublicURL, "/")
	config.CollaboraInternalURL = strings.TrimRight(config.CollaboraInternalURL, "/")
	config.WOPIHostURL = strings.TrimRight(config.WOPIHostURL, "/")
	config.WOPIPublicURL = strings.TrimRight(config.WOPIPublicURL, "/")
	config.AIAPIURL = strings.TrimRight(config.AIAPIURL, "/")
	return config, nil
}

func NewHandler(input Config) (http.Handler, error) {
	config, err := normalizeConfig(input)
	if err != nil {
		return nil, err
	}
	if config.DocsDir == "" {
		return nil, errors.New("WOPI_DOCS_DIR is required")
	}
	if err := os.MkdirAll(config.DocsDir, 0o750); err != nil {
		return nil, fmt.Errorf("create WOPI_DOCS_DIR: %w", err)
	}
	instance := &app{
		config: config,
		client: &http.Client{Timeout: 30 * time.Second},
		users:  listUsers(config.UserCount),
	}
	if info, err := os.Stat(config.PublicDir); err == nil && info.IsDir() {
		instance.staticRoot = config.PublicDir
		instance.static = http.FileServer(http.Dir(config.PublicDir))
	}
	return instance, nil
}

func (a *app) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", a.config.CORSOrigin)
	w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type,X-WOPI-Override,X-WOPI-Lock")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "same-origin")
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	switch {
	case r.URL.Path == "/health" && r.Method == http.MethodGet:
		a.health(w)
	case r.URL.Path == "/api/docs" && r.Method == http.MethodGet:
		a.documents(w)
	case r.URL.Path == "/api/users" && r.Method == http.MethodGet:
		a.apiUsers(w)
	case r.URL.Path == "/api/config" && r.Method == http.MethodGet:
		a.editorConfig(w, r)
	case r.URL.Path == "/api/ai/complete" && r.Method == http.MethodPost:
		a.aiComplete(w, r)
	case strings.HasPrefix(r.URL.Path, "/wopi/files/"):
		a.wopi(w, r)
	case r.Method == http.MethodGet && a.static != nil:
		a.static.ServeHTTP(w, r)
	default:
		http.NotFound(w, r)
	}
}

func (a *app) health(w http.ResponseWriter) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":           true,
		"aiConfigured": a.config.AIAPIURL != "",
		"docsDir":      a.config.DocsDir,
		"docCount":     len(a.listDocuments()),
		"userCount":    len(a.users),
	})
}

func (a *app) documents(w http.ResponseWriter) {
	writeJSON(w, http.StatusOK, map[string]any{
		"docsDir":     a.config.DocsDir,
		"defaultFile": a.config.DefaultFile,
		"files":       a.listDocuments(),
		"users":       a.users,
		"userCount":   len(a.users),
		"hint":        "Copy .docx into test-docs/. Use ?file=&user=user-01 and Open N tabs for load tests.",
	})
}

func (a *app) apiUsers(w http.ResponseWriter) {
	writeJSON(w, http.StatusOK, map[string]any{"users": a.users, "userCount": len(a.users)})
}

func (a *app) editorConfig(w http.ResponseWriter, r *http.Request) {
	requested := safeName(r.URL.Query().Get("file"))
	if requested == "" {
		requested = a.config.DefaultFile
	}
	doc := a.resolveDocument(requested)
	if doc == nil {
		doc = a.resolveDocument(a.config.DefaultFile)
	}
	if doc == nil {
		available := make([]string, 0)
		for _, item := range a.listDocuments() {
			available = append(available, item.Name)
		}
		writeJSON(w, http.StatusNotFound, map[string]any{
			"error":     "document not found: " + requested,
			"available": available,
			"hint":      "Put .docx files in test-docs/ (mounted at /docs).",
		})
		return
	}

	user := a.resolveUser(firstNonEmpty(r.URL.Query().Get("user"), r.URL.Query().Get("access_token")))
	discoveryURL := a.config.CollaboraInternalURL + "/hosting/discovery"
	request, err := http.NewRequestWithContext(r.Context(), http.MethodGet, discoveryURL, nil)
	if err != nil {
		writeError(w, http.StatusBadGateway, "invalid Collabora discovery URL")
		return
	}
	response, err := a.client.Do(request)
	if err != nil {
		writeError(w, http.StatusBadGateway, "discovery failed")
		return
	}
	defer response.Body.Close()
	xml, err := io.ReadAll(io.LimitReader(response.Body, 4*1024*1024))
	if err != nil {
		writeError(w, http.StatusBadGateway, "discovery failed")
		return
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"error":        fmt.Sprintf("discovery failed: %d", response.StatusCode),
			"discoveryUrl": discoveryURL,
		})
		return
	}
	match := discoveryAction.FindSubmatch(xml)
	if len(match) != 2 {
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"error":        "no docx edit urlsrc in discovery",
			"discoveryUrl": discoveryURL,
		})
		return
	}
	urlSource := rewritePublicURL(string(match[1]), a.config.CollaboraPublicURL)
	fileID := url.PathEscape(doc.Name)
	wopiSource := a.config.WOPIHostURL + "/wopi/files/" + fileID
	editorURL := strings.TrimSuffix(urlSource, "?") +
		"?WOPISrc=" + encodeURIComponent(wopiSource) +
		"&gx=" + encodeURIComponent(a.config.BrandingCacheBust)

	writeJSON(w, http.StatusOK, map[string]any{
		"productName":        "GramX Docs POC",
		"collaboraPublicUrl": a.config.CollaboraPublicURL,
		"wopiHostUrl":        a.config.WOPIHostURL,
		"wopiPublicUrl":      a.config.WOPIPublicURL,
		"urlsrc":             urlSource,
		"wopiSrc":            wopiSource,
		"accessToken":        user.AccessToken,
		"cacheBust":          a.config.BrandingCacheBust,
		"editorUrl":          editorURL,
		"fileId":             doc.Name,
		"fileName":           doc.Name,
		"fileSource":         doc.Source,
		"fileSizeBytes":      doc.SizeBytes,
		"user":               user,
		"users":              a.users,
		"aiConfigured":       a.config.AIAPIURL != "",
		"aiModel":            map[bool]string{true: a.config.AIModel, false: "poc-local"}[a.config.AIAPIURL != ""],
		"files":              a.listDocuments(),
	})
}

func (a *app) wopi(w http.ResponseWriter, r *http.Request) {
	relative := strings.TrimPrefix(r.URL.Path, "/wopi/files/")
	isContents := strings.HasSuffix(relative, "/contents")
	if isContents {
		relative = strings.TrimSuffix(relative, "/contents")
	}
	name, err := url.PathUnescape(relative)
	if err != nil || safeName(name) == "" {
		http.NotFound(w, r)
		return
	}
	doc := a.resolveDocument(name)
	if doc == nil {
		http.NotFound(w, r)
		return
	}

	switch {
	case r.Method == http.MethodGet && !isContents:
		a.checkFileInfo(w, r, doc)
	case r.Method == http.MethodGet && isContents:
		a.getFile(w, r, doc)
	case r.Method == http.MethodPost && isContents:
		a.putFile(w, r, doc)
	default:
		w.WriteHeader(http.StatusNotImplemented)
	}
}

func (a *app) checkFileInfo(w http.ResponseWriter, r *http.Request, doc *resolvedDocument) {
	mutex := a.fileMutex(doc.Name)
	mutex.Lock()
	defer mutex.Unlock()
	if current := a.resolveDocument(doc.Name); current != nil {
		doc = current
	}
	user := a.resolveUser(firstNonEmpty(r.URL.Query().Get("access_token"), r.URL.Query().Get("user")))
	writeJSON(w, http.StatusOK, map[string]any{
		"BaseFileName":               doc.Name,
		"Size":                       doc.SizeBytes,
		"Version":                    strconv.FormatInt(doc.ModTime.UnixMilli(), 10),
		"OwnerId":                    "poc-owner",
		"UserId":                     user.ID,
		"UserFriendlyName":           user.Name,
		"UserCanWrite":               true,
		"UserCanNotWriteRelative":    true,
		"HideChangeTrackingControls": false,
		"EnableRemoteAIContent":      true,
		"DisableAISettings":          false,
		"SupportsLocks":              false,
		"SupportsUpdate":             true,
		"SupportsGetLock":            false,
		"SupportsExtendedLockLength": false,
	})
}

func (a *app) getFile(w http.ResponseWriter, r *http.Request, doc *resolvedDocument) {
	mutex := a.fileMutex(doc.Name)
	mutex.Lock()
	defer mutex.Unlock()

	current := a.resolveDocument(doc.Name)
	if current == nil {
		http.NotFound(w, r)
		return
	}
	file, err := os.Open(current.Path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not stat document")
		return
	}
	if maximum := r.Header.Get("X-WOPI-MaxExpectedSize"); maximum != "" {
		value, err := strconv.ParseInt(maximum, 10, 64)
		if err == nil && info.Size() > value {
			w.WriteHeader(http.StatusPreconditionFailed)
			return
		}
	}
	w.Header().Set("Content-Type", docxContentType)
	w.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	w.Header().Set("X-WOPI-ItemVersion", strconv.FormatInt(info.ModTime().UnixMilli(), 10))
	w.WriteHeader(http.StatusOK)
	if _, err := io.Copy(w, file); err != nil {
		log.Printf("[wopi-demo-go] GetFile %q: %v", doc.Name, err)
	}
}

func (a *app) putFile(w http.ResponseWriter, r *http.Request, doc *resolvedDocument) {
	if r.ContentLength > a.config.MaxFileSize {
		writeError(w, http.StatusRequestEntityTooLarge, "document exceeds maximum size")
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, a.config.MaxFileSize+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "could not read document")
		return
	}
	if int64(len(body)) > a.config.MaxFileSize {
		writeError(w, http.StatusRequestEntityTooLarge, "document exceeds maximum size")
		return
	}

	targetPath := doc.Path
	if doc.Source == "samples" {
		targetPath = filepath.Join(a.config.DocsDir, doc.Name)
	}
	mutex := a.fileMutex(doc.Name)
	mutex.Lock()
	defer mutex.Unlock()

	if err := atomicWrite(targetPath, body); err != nil {
		log.Printf("[wopi-demo-go] PutFile %q: %v", doc.Name, err)
		writeError(w, http.StatusInternalServerError, "could not save document")
		return
	}
	info, err := os.Stat(targetPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not stat saved document")
		return
	}
	w.Header().Set("X-WOPI-ItemVersion", strconv.FormatInt(info.ModTime().UnixMilli(), 10))
	writeJSON(w, http.StatusOK, map[string]any{"LastModifiedTime": info.ModTime().UTC().Format(time.RFC3339Nano)})
}

func (a *app) fileMutex(path string) *sync.Mutex {
	value, _ := a.fileLocks.LoadOrStore(path, &sync.Mutex{})
	return value.(*sync.Mutex)
}

type aiRequest struct {
	Prompt  string `json:"prompt"`
	Context string `json:"context"`
	Mode    string `json:"mode"`
}

func (a *app) aiComplete(w http.ResponseWriter, r *http.Request) {
	var input aiRequest
	decoder := json.NewDecoder(io.LimitReader(r.Body, 1024*1024+1))
	if err := decoder.Decode(&input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	input.Prompt = strings.TrimSpace(input.Prompt)
	input.Context = strings.TrimSpace(input.Context)
	input.Mode = strings.TrimSpace(input.Mode)
	if input.Mode == "" {
		input.Mode = "rewrite"
	}
	if input.Prompt == "" && input.Context == "" {
		writeError(w, http.StatusBadRequest, "prompt or context required")
		return
	}
	if a.config.AIAPIURL != "" {
		a.remoteAI(w, r, input)
		return
	}

	source := firstNonEmpty(input.Context, input.Prompt)
	text := source
	if input.Mode == "explain" {
		preview := []rune(source)
		suffix := ""
		if len(preview) > 180 {
			preview = preview[:180]
			suffix = "…"
		}
		text = fmt.Sprintf("This tracked change updates: “%s%s”. Review whether the wording remains consistent with the rest of the lease before accepting.", string(preview), suffix)
	} else if input.Mode == "suggest" || input.Mode == "rewrite" {
		text = strings.Join(strings.Fields(source), " ")
		text = regexp.MustCompile(`(?i)\bshall\b`).ReplaceAllString(text, "must")
		text = regexp.MustCompile(`(?i)\bhereinafter\b`).ReplaceAllString(text, "in this agreement")
		if text == strings.TrimSpace(source) {
			text = strings.TrimSpace(source) + " (clarified)"
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"text": text, "provider": "poc-local", "model": "poc-local"})
}

func (a *app) remoteAI(w http.ResponseWriter, r *http.Request, input aiRequest) {
	system := "You are a writing assistant for a commercial lease agreement. Improve clarity while keeping legal meaning. Return only the replacement text."
	if input.Mode == "explain" {
		system = "You are a legal document review assistant. Explain the tracked change briefly and clearly for an editor. Return plain text only."
	} else if input.Mode == "suggest" {
		system = "You are a legal document review assistant. Suggest a clearer alternative for the tracked change. Return only the replacement text, no quotes or preamble."
	}
	parts := make([]string, 0, 2)
	if input.Context != "" {
		parts = append(parts, "Tracked change / selection:\n"+input.Context)
	}
	if input.Prompt != "" {
		parts = append(parts, "Instruction:\n"+input.Prompt)
	} else {
		parts = append(parts, "Improve this text.")
	}
	payload := map[string]any{
		"model":       a.config.AIModel,
		"temperature": 0.3,
		"messages": []map[string]string{
			{"role": "system", "content": system},
			{"role": "user", "content": strings.Join(parts, "\n\n")},
		},
	}
	body, err := json.Marshal(payload)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not build AI request")
		return
	}
	endpoint := a.config.AIAPIURL
	if !strings.HasSuffix(endpoint, "/chat/completions") {
		endpoint += "/chat/completions"
	}
	request, err := http.NewRequestWithContext(r.Context(), http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		writeError(w, http.StatusBadGateway, "invalid AI provider URL")
		return
	}
	request.Header.Set("Content-Type", "application/json")
	if a.config.AIAPIKey != "" {
		request.Header.Set("Authorization", "Bearer "+a.config.AIAPIKey)
	}
	response, err := a.client.Do(request)
	if err != nil {
		writeError(w, http.StatusBadGateway, "AI provider request failed")
		return
	}
	defer response.Body.Close()
	var result struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
			Text string `json:"text"`
		} `json:"choices"`
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 4*1024*1024)).Decode(&result); err != nil {
		writeError(w, http.StatusBadGateway, "AI provider returned invalid JSON")
		return
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		message := result.Error.Message
		if message == "" {
			message = fmt.Sprintf("AI provider HTTP %d", response.StatusCode)
		}
		writeError(w, http.StatusBadGateway, message)
		return
	}
	text := ""
	if len(result.Choices) > 0 {
		text = firstNonEmpty(result.Choices[0].Message.Content, result.Choices[0].Text)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"text": strings.TrimSpace(text), "provider": "remote", "model": a.config.AIModel,
	})
}

func (a *app) resolveDocument(name string) *resolvedDocument {
	name = safeName(name)
	if name == "" {
		return nil
	}
	for _, item := range []struct {
		dir    string
		source string
	}{{a.config.DocsDir, "test-docs"}, {a.config.SamplesDir, "samples"}} {
		path := filepath.Join(item.dir, name)
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		return &resolvedDocument{
			Document: Document{
				ID: name, Name: name, Source: item.source, SizeBytes: info.Size(),
				SizeLabel: sizeLabel(info.Size()), MtimeMS: float64(info.ModTime().UnixNano()) / 1e6,
			},
			Path: path, ModTime: info.ModTime(),
		}
	}
	return nil
}

func (a *app) listDocuments() []Document {
	seen := make(map[string]bool)
	documents := make([]Document, 0)
	for _, item := range []struct {
		dir    string
		source string
	}{{a.config.DocsDir, "test-docs"}, {a.config.SamplesDir, "samples"}} {
		entries, err := os.ReadDir(item.dir)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() || !docxPattern.MatchString(name) || seen[name] {
				continue
			}
			info, err := entry.Info()
			if err != nil || !info.Mode().IsRegular() {
				continue
			}
			seen[name] = true
			documents = append(documents, Document{
				ID: name, Name: name, Source: item.source, SizeBytes: info.Size(),
				SizeLabel: sizeLabel(info.Size()), MtimeMS: float64(info.ModTime().UnixNano()) / 1e6,
			})
		}
	}
	sort.Slice(documents, func(i, j int) bool {
		if documents[i].SizeBytes != documents[j].SizeBytes {
			return documents[i].SizeBytes > documents[j].SizeBytes
		}
		return documents[i].Name < documents[j].Name
	})
	return documents
}

func (a *app) resolveUser(raw string) User {
	value := strings.TrimSpace(raw)
	if value == "" {
		return a.users[0]
	}
	key := strings.ToLower(value)
	if strings.HasPrefix(key, "poc-user-") {
		key = strings.TrimPrefix(key, "poc-")
	}
	for _, user := range a.users {
		if user.ID == key || user.AccessToken == value || strings.ToLower(user.ShortName) == key {
			return user
		}
	}
	return a.users[0]
}

func listUsers(count int) []User {
	colors := []string{"#1a73e8", "#188038", "#c5221f", "#f9ab00", "#9334e6", "#007b83", "#e37400", "#d93025", "#1967d2", "#137333"}
	users := make([]User, 0, count)
	for index := 1; index <= count; index++ {
		id := fmt.Sprintf("user-%02d", index)
		users = append(users, User{
			ID: id, Name: fmt.Sprintf("Test User %02d", index), ShortName: fmt.Sprintf("U%02d", index),
			AccessToken: "poc-" + id, Color: colors[(index-1)%len(colors)],
		})
	}
	return users
}

func safeName(name string) string {
	if name == "" || name != filepath.Base(name) || strings.Contains(name, "..") || !docxPattern.MatchString(name) {
		return ""
	}
	return name
}

func atomicWrite(path string, body []byte) error {
	mode := os.FileMode(0o640)
	info, err := os.Stat(path)
	if err == nil {
		mode = info.Mode().Perm()
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(path), ".wopi-save-*")
	if err != nil {
		return err
	}
	tempName := temp.Name()
	defer os.Remove(tempName)
	if err := temp.Chmod(mode); err != nil {
		temp.Close()
		return err
	}
	if _, err := temp.Write(body); err != nil {
		temp.Close()
		return err
	}
	if err := temp.Sync(); err != nil {
		temp.Close()
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	return os.Rename(tempName, path)
}

func rewritePublicURL(raw, publicBase string) string {
	source, err := url.Parse(raw)
	if err != nil {
		return strings.TrimSuffix(raw, "?")
	}
	publicURL, err := url.Parse(publicBase)
	if err == nil && publicURL.Scheme != "" && publicURL.Host != "" {
		source.Scheme = publicURL.Scheme
		source.Host = publicURL.Host
	}
	source.ForceQuery = false
	return strings.TrimSuffix(source.String(), "?")
}

func encodeURIComponent(value string) string {
	return strings.ReplaceAll(url.QueryEscape(value), "+", "%20")
}

func sizeLabel(size int64) string {
	if size >= 1024*1024 {
		return fmt.Sprintf("%.1f MB", float64(size)/1024/1024)
	}
	return fmt.Sprintf("%d KB", max(int64(1), (size+512)/1024))
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("[wopi-demo-go] JSON response: %v", err)
	}
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func envInt(name string, fallback int) (int, error) {
	raw := os.Getenv(name)
	if raw == "" {
		return fallback, nil
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return 0, fmt.Errorf("%s must be an integer: %w", name, err)
	}
	return value, nil
}

func envInt64(name string, fallback int64) (int64, error) {
	raw := os.Getenv(name)
	if raw == "" {
		return fallback, nil
	}
	value, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("%s must be an integer: %w", name, err)
	}
	return value, nil
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}

func init() {
	mime.AddExtensionType(".docx", docxContentType)
}
