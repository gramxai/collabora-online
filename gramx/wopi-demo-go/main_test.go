package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestWOPIFileContract(t *testing.T) {
	docsDir := t.TempDir()
	const fileName = "agreement.docx"
	const original = "original-docx"
	if err := os.WriteFile(filepath.Join(docsDir, fileName), []byte(original), 0o600); err != nil {
		t.Fatal(err)
	}

	handler, err := NewHandler(Config{
		DocsDir:     docsDir,
		SamplesDir:  t.TempDir(),
		PublicDir:   t.TempDir(),
		DefaultFile: fileName,
		UserCount:   3,
		MaxFileSize: 1024,
	})
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(handler)
	defer server.Close()

	t.Run("CheckFileInfo exposes writable docx metadata", func(t *testing.T) {
		response := get(t, server.URL+"/wopi/files/"+fileName+"?access_token=poc-user-02")
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK {
			t.Fatalf("status = %d", response.StatusCode)
		}

		var info map[string]any
		decodeJSON(t, response.Body, &info)
		if info["BaseFileName"] != fileName {
			t.Fatalf("BaseFileName = %v", info["BaseFileName"])
		}
		if info["UserId"] != "user-02" {
			t.Fatalf("UserId = %v", info["UserId"])
		}
		if info["SupportsUpdate"] != true || info["SupportsLocks"] != false {
			t.Fatalf("unexpected capabilities: %#v", info)
		}
	})

	t.Run("GetFile streams current bytes", func(t *testing.T) {
		response := get(t, server.URL+"/wopi/files/"+fileName+"/contents?access_token=poc-user-01")
		defer response.Body.Close()
		body, err := io.ReadAll(response.Body)
		if err != nil {
			t.Fatal(err)
		}
		if response.StatusCode != http.StatusOK || string(body) != original {
			t.Fatalf("status = %d, body = %q", response.StatusCode, body)
		}
	})

	t.Run("PutFile atomically replaces current bytes", func(t *testing.T) {
		const updated = "updated-docx"
		response := post(t, server.URL+"/wopi/files/"+fileName+"/contents?access_token=poc-user-01", []byte(updated))
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK {
			t.Fatalf("status = %d", response.StatusCode)
		}

		got, err := os.ReadFile(filepath.Join(docsDir, fileName))
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != updated {
			t.Fatalf("saved bytes = %q", got)
		}
	})

	t.Run("PutFile rejects oversized documents", func(t *testing.T) {
		response := post(t, server.URL+"/wopi/files/"+fileName+"/contents", bytes.Repeat([]byte("x"), 1025))
		defer response.Body.Close()
		if response.StatusCode != http.StatusRequestEntityTooLarge {
			t.Fatalf("status = %d", response.StatusCode)
		}
	})

	t.Run("invalid file IDs do not escape storage roots", func(t *testing.T) {
		response := get(t, server.URL+"/wopi/files/%2e%2e%2fsecret.docx")
		defer response.Body.Close()
		if response.StatusCode != http.StatusNotFound {
			t.Fatalf("status = %d", response.StatusCode)
		}
	})
}

func TestGetFileRefreshesMetadataAfterConcurrentSave(t *testing.T) {
	docsDir := t.TempDir()
	path := filepath.Join(docsDir, "agreement.docx")
	if err := os.WriteFile(path, []byte("old"), 0o600); err != nil {
		t.Fatal(err)
	}
	handler, err := NewHandler(Config{
		DocsDir: docsDir, SamplesDir: t.TempDir(), PublicDir: t.TempDir(), MaxFileSize: 1024,
	})
	if err != nil {
		t.Fatal(err)
	}
	instance := handler.(*app)
	staleDocument := instance.resolveDocument("agreement.docx")
	if err := os.WriteFile(path, []byte("new-and-longer"), 0o600); err != nil {
		t.Fatal(err)
	}

	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/wopi/files/agreement.docx/contents", nil)
	instance.getFile(response, request, staleDocument)

	if response.Header().Get("Content-Length") != "14" {
		t.Fatalf("Content-Length = %q", response.Header().Get("Content-Length"))
	}
	if response.Body.String() != "new-and-longer" {
		t.Fatalf("body = %q", response.Body.String())
	}
}

func TestPutFileCopiesBakedSampleToPersistentDocs(t *testing.T) {
	docsDir := t.TempDir()
	samplesDir := t.TempDir()
	const fileName = "sample.docx"
	samplePath := filepath.Join(samplesDir, fileName)
	if err := os.WriteFile(samplePath, []byte("baked"), 0o600); err != nil {
		t.Fatal(err)
	}
	handler, err := NewHandler(Config{
		DocsDir: docsDir, SamplesDir: samplesDir, PublicDir: t.TempDir(), MaxFileSize: 1024,
	})
	if err != nil {
		t.Fatal(err)
	}
	staleSample := handler.(*app).resolveDocument(fileName)
	server := httptest.NewServer(handler)
	defer server.Close()

	response := post(t, server.URL+"/wopi/files/"+fileName+"/contents", []byte("persistent"))
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", response.StatusCode)
	}
	saved, err := os.ReadFile(filepath.Join(docsDir, fileName))
	if err != nil {
		t.Fatal(err)
	}
	if string(saved) != "persistent" {
		t.Fatalf("persistent bytes = %q", saved)
	}
	original, err := os.ReadFile(samplePath)
	if err != nil {
		t.Fatal(err)
	}
	if string(original) != "baked" {
		t.Fatalf("baked sample was modified: %q", original)
	}

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/wopi/files/"+fileName+"/contents", nil)
	handler.(*app).getFile(recorder, request, staleSample)
	if recorder.Body.String() != "persistent" {
		t.Fatalf("stale sample lookup returned %q after persistent copy", recorder.Body.String())
	}
}

func TestDemoAPIContract(t *testing.T) {
	docsDir := t.TempDir()
	const fileName = "agreement.docx"
	if err := os.WriteFile(filepath.Join(docsDir, fileName), []byte("docx"), 0o600); err != nil {
		t.Fatal(err)
	}

	discovery := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/xml")
		io.WriteString(w, `<wopi-discovery><net-zone><app name="word"><action ext="docx" name="edit" urlsrc="http://collabora.internal/browser/hash/cool.html?"/></app></net-zone></wopi-discovery>`)
	}))
	defer discovery.Close()

	handler, err := NewHandler(Config{
		DocsDir:              docsDir,
		SamplesDir:           t.TempDir(),
		PublicDir:            t.TempDir(),
		DefaultFile:          fileName,
		UserCount:            2,
		MaxFileSize:          1024,
		CollaboraInternalURL: discovery.URL,
		CollaboraPublicURL:   "https://office.example.com",
		WOPIHostURL:          "https://wopi.internal",
		WOPIPublicURL:        "https://docs.example.com",
	})
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(handler)
	defer server.Close()

	t.Run("lists documents and users", func(t *testing.T) {
		response := get(t, server.URL+"/api/docs")
		defer response.Body.Close()
		var body struct {
			Files []Document `json:"files"`
			Users []User     `json:"users"`
		}
		decodeJSON(t, response.Body, &body)
		if len(body.Files) != 1 || body.Files[0].Name != fileName {
			t.Fatalf("files = %#v", body.Files)
		}
		if len(body.Users) != 2 {
			t.Fatalf("users = %#v", body.Users)
		}
	})

	t.Run("builds browser-facing editor config from discovery", func(t *testing.T) {
		response := get(t, server.URL+"/api/config?file="+fileName+"&user=user-02")
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK {
			t.Fatalf("status = %d", response.StatusCode)
		}
		var body map[string]any
		decodeJSON(t, response.Body, &body)
		if body["urlsrc"] != "https://office.example.com/browser/hash/cool.html" {
			t.Fatalf("urlsrc = %v", body["urlsrc"])
		}
		if body["wopiSrc"] != "https://wopi.internal/wopi/files/agreement.docx" {
			t.Fatalf("wopiSrc = %v", body["wopiSrc"])
		}
		if body["accessToken"] != "poc-user-02" {
			t.Fatalf("accessToken = %v", body["accessToken"])
		}
	})

	t.Run("local AI fallback preserves the Node demo response", func(t *testing.T) {
		payload := []byte(`{"mode":"rewrite","context":"Tenant shall pay hereinafter."}`)
		response := postJSON(t, server.URL+"/api/ai/complete", payload)
		defer response.Body.Close()
		var body map[string]any
		decodeJSON(t, response.Body, &body)
		if body["text"] != "Tenant must pay in this agreement." || body["provider"] != "poc-local" {
			t.Fatalf("body = %#v", body)
		}
	})
}

func get(t *testing.T, url string) *http.Response {
	t.Helper()
	response, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	return response
}

func post(t *testing.T, url string, body []byte) *http.Response {
	t.Helper()
	response, err := http.Post(url, "application/octet-stream", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	return response
}

func postJSON(t *testing.T, url string, body []byte) *http.Response {
	t.Helper()
	response, err := http.Post(url, "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	return response
}

func decodeJSON(t *testing.T, body io.Reader, target any) {
	t.Helper()
	if err := json.NewDecoder(body).Decode(target); err != nil {
		t.Fatal(err)
	}
}
