package main

import (
	"context"
	"errors"

	skyledgermobile "sky-ledger-desktop/plugins/skyledger-mobile"
)

// ErrMobileUnsupported is returned on desktop hosts where mobile-only native
// plugin capabilities are unavailable.
var ErrMobileUnsupported = errors.ErrUnsupported

// MobileBridge exposes thin mobile plugin capabilities to Go and frontend IPC
// while safely degrading on desktop targets. Importing skyledgermobile also
// registers plugins/skyledger-mobile/mygo-plugin.json for mobile builds.
type MobileBridge struct {
	client *skyledgermobile.Client
}

func newMobileBridge(caller skyledgermobile.Caller) *MobileBridge {
	return &MobileBridge{client: skyledgermobile.NewClient(caller)}
}

// Available reports whether the current runtime supports mobile plugin calls.
func (b *MobileBridge) Available() bool {
	return skyledgermobile.IsMobilePlatform()
}

// AppGroupContainerPath returns the iOS App Group shared container path.
func (b *MobileBridge) AppGroupContainerPath(ctx context.Context, groupID string) (string, error) {
	return b.client.AppGroupContainerPath(ctx, groupID)
}

// ReloadWidgets requests an iOS WidgetKit timeline reload.
func (b *MobileBridge) ReloadWidgets(ctx context.Context) error {
	return b.client.ReloadWidgets(ctx)
}

// PrintPage triggers the mobile WebView print dialog.
func (b *MobileBridge) PrintPage(ctx context.Context, jobName string) (string, error) {
	return b.client.PrintPage(ctx, jobName)
}

// SetPendingNotificationScope binds or clears the Android pending payment scope.
func (b *MobileBridge) SetPendingNotificationScope(ctx context.Context, scope string) error {
	return b.client.SetPendingNotificationScope(ctx, scope)
}

// PeekPendingNotifications reads pending Android payment notifications for scope.
func (b *MobileBridge) PeekPendingNotifications(ctx context.Context, scope string) (skyledgermobile.PendingNotificationsResult, error) {
	return b.client.PeekPendingNotifications(ctx, scope)
}

// AckPendingNotifications acknowledges processed Android payment notifications.
func (b *MobileBridge) AckPendingNotifications(ctx context.Context, scope string, hashes []string) error {
	return b.client.AckPendingNotifications(ctx, scope, hashes)
}

// SafeArea returns mobile safe-area insets in CSS pixels, degrading to zeros on desktop.
func (b *MobileBridge) SafeArea(ctx context.Context) (skyledgermobile.SafeAreaInsets, error) {
	insets, err := b.client.SafeArea(ctx)
	if errors.Is(err, errors.ErrUnsupported) {
		return skyledgermobile.SafeAreaInsets{}, nil
	}
	return insets, err
}

// InstallApk downloads and launches the Android system package installer for an APK.
func (b *MobileBridge) InstallApk(ctx context.Context, apkURL, sha256 string) (skyledgermobile.InstallApkResult, error) {
	return b.client.InstallApk(ctx, apkURL, sha256)
}

// OpenExternalUrl opens an allowed external URL (https / itms-apps / itms-beta) on mobile.
func (b *MobileBridge) OpenExternalUrl(ctx context.Context, rawURL string) error {
	return b.client.OpenExternalUrl(ctx, rawURL)
}
