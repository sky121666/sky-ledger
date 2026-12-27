// Package skyledgermobile provides thin MyGo mobile plugin bindings for
// sky账本 platform-specific capabilities (iOS App Group / WidgetKit / WebView
// print, Android pending payment notifications / safe-area insets / print).
//
// No MyGo or native APIs are called from init().
package skyledgermobile

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"runtime"
	"strings"

	"github.com/egoist/mygo"
)

const (
	// PluginID matches mobile.id in mygo-plugin.json.
	PluginID = "skyledger_mobile"
	// DefaultAppGroupID is the shared iOS App Group identifier for widgets and share extensions.
	DefaultAppGroupID = "group.com.skyapp.skyledger"
)

// PendingNotification mirrors the Android PaymentNotificationService queue item schema.
type PendingNotification struct {
	Hash        string `json:"hash"`
	AmountCents int64  `json:"amount_cents"`
	Merchant    string `json:"merchant"`
	Source      string `json:"source"`
	CreatedAt   string `json:"created_at"`
}

// PendingNotificationsResult is returned by PeekPendingNotifications.
type PendingNotificationsResult struct {
	Scope string                `json:"scope"`
	Items []PendingNotification `json:"items"`
}

// SafeAreaInsets represents CSS pixel safe-area insets reported by the mobile host.
type SafeAreaInsets struct {
	Top    int `json:"top"`
	Right  int `json:"right"`
	Bottom int `json:"bottom"`
	Left   int `json:"left"`
}

// InstallApkResult describes the outcome of the Android in-app APK installer call.
type InstallApkResult struct {
	Status string `json:"status"`
}

// Caller abstracts mygo.Native(PluginID).Call so callers and tests can inject a stub.
type Caller interface {
	Call(ctx context.Context, method string, args, reply any) error
}

// Client wraps calls to the skyledger_mobile native plugin.
type Client struct {
	caller Caller
}

// NewClient creates a Client backed by the given Caller, or mygo.Native(PluginID) when nil.
func NewClient(caller Caller) *Client {
	return &Client{caller: caller}
}

// IsMobilePlatform reports whether the current Go target is iOS or Android.
func IsMobilePlatform() bool {
	return runtime.GOOS == "ios" || runtime.GOOS == "android"
}

func (c *Client) invoke(ctx context.Context, method string, args, reply any) error {
	if c != nil && c.caller != nil {
		return c.caller.Call(ctx, method, args, reply)
	}
	if !IsMobilePlatform() {
		return errors.ErrUnsupported
	}
	return mygo.Native(PluginID).Call(ctx, method, args, reply)
}

// AppGroupContainerPath returns the filesystem path of the iOS App Group container.
func (c *Client) AppGroupContainerPath(ctx context.Context, groupID string) (string, error) {
	if groupID == "" {
		groupID = DefaultAppGroupID
	}
	var res struct {
		Path string `json:"path"`
	}
	if err := c.invoke(ctx, "appGroupContainerPath", map[string]string{"groupId": groupID}, &res); err != nil {
		return "", err
	}
	return res.Path, nil
}

// ReloadWidgets requests WidgetKit (iOS) to reload all timelines.
func (c *Client) ReloadWidgets(ctx context.Context) error {
	return c.invoke(ctx, "reloadWidgets", nil, nil)
}

// PrintPage opens the native print sheet for the active WebView.
func (c *Client) PrintPage(ctx context.Context, jobName string) (string, error) {
	if jobName == "" {
		jobName = "sky账本"
	}
	var res struct {
		Status string `json:"status"`
	}
	if err := c.invoke(ctx, "printPage", map[string]string{"name": jobName}, &res); err != nil {
		return "", err
	}
	return res.Status, nil
}

// SetPendingNotificationScope binds or clears the Android pending payment notification scope.
func (c *Client) SetPendingNotificationScope(ctx context.Context, scope string) error {
	return c.invoke(ctx, "setPendingNotificationScope", map[string]string{"scope": scope}, nil)
}

// PeekPendingNotifications reads queued Android payment notifications for scope.
func (c *Client) PeekPendingNotifications(ctx context.Context, scope string) (PendingNotificationsResult, error) {
	var res PendingNotificationsResult
	if err := c.invoke(ctx, "peekPendingNotifications", map[string]string{"scope": scope}, &res); err != nil {
		return PendingNotificationsResult{}, err
	}
	if res.Items == nil {
		res.Items = []PendingNotification{}
	}
	return res, nil
}

// AckPendingNotifications acknowledges and removes processed Android payment notification hashes.
func (c *Client) AckPendingNotifications(ctx context.Context, scope string, hashes []string) error {
	if hashes == nil {
		hashes = []string{}
	}
	return c.invoke(ctx, "ackPendingNotifications", map[string]any{"scope": scope, "hashes": hashes}, nil)
}

// SafeArea queries the mobile window safe-area insets in CSS pixels.
func (c *Client) SafeArea(ctx context.Context) (SafeAreaInsets, error) {
	var res SafeAreaInsets
	if err := c.invoke(ctx, "safeArea", nil, &res); err != nil {
		return SafeAreaInsets{}, err
	}
	return res, nil
}

// InstallApk downloads an APK on Android, verifies optional sha256, and launches the system installer.
func (c *Client) InstallApk(ctx context.Context, apkURL, sha256 string) (InstallApkResult, error) {
	trimmedURL := strings.TrimSpace(apkURL)
	parsed, err := url.Parse(trimmedURL)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.Host == "" {
		return InstallApkResult{}, fmt.Errorf("invalid apk url: %q", apkURL)
	}
	args := map[string]string{
		"url":    trimmedURL,
		"sha256": strings.ToLower(strings.TrimSpace(sha256)),
	}
	var res InstallApkResult
	if err := c.invoke(ctx, "installApk", args, &res); err != nil {
		return InstallApkResult{}, err
	}
	return res, nil
}

// OpenExternalUrl opens an external URL (https, http, itms-apps, or itms-beta) on mobile.
func (c *Client) OpenExternalUrl(ctx context.Context, rawURL string) error {
	trimmedURL := strings.TrimSpace(rawURL)
	parsed, err := url.Parse(trimmedURL)
	scheme := ""
	if parsed != nil {
		scheme = strings.ToLower(parsed.Scheme)
	}
	if err != nil || parsed.Host == "" || (scheme != "https" && scheme != "http" && scheme != "itms-apps" && scheme != "itms-beta") {
		return fmt.Errorf("unsupported external url: %q", rawURL)
	}
	return c.invoke(ctx, "openExternalUrl", map[string]string{"url": trimmedURL}, nil)
}
