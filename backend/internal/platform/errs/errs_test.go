package errs

import (
	"errors"
	"fmt"
	"net/http"
	"testing"
)

func TestConstructorsAndStatusMapping(t *testing.T) {
	cases := []struct {
		name       string
		err        error
		wantStatus int
		wantCode   string
		wantMsg    string
	}{
		{"BadRequest", BadRequest("无效金额"), http.StatusBadRequest, "400", "无效金额"},
		{"Unauthorized", Unauthorized("未登录"), http.StatusUnauthorized, "401", "未登录"},
		{"Forbidden", Forbidden("无权限"), http.StatusForbidden, "403", "无权限"},
		{"NotFound", NotFound("记录不存在"), http.StatusNotFound, "404", "记录不存在"},
		{"Conflict", Conflict("版本冲突"), http.StatusConflict, "409", "版本冲突"},
		{"TooManyRequests", TooManyRequests("请求过于频繁"), http.StatusTooManyRequests, "429", "请求过于频繁"},
		{"Internal", Internal("服务内部错误"), http.StatusInternalServerError, "500", "服务内部错误"},
		{"Invalid", Invalid(), http.StatusBadRequest, "400", "请求参数无效"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if tc.err == nil {
				t.Fatalf("%s returned nil", tc.name)
			}
			if tc.err.Error() != tc.wantMsg {
				t.Fatalf("Error() = %q, want %q", tc.err.Error(), tc.wantMsg)
			}
			var appErr *AppError
			if !errors.As(tc.err, &appErr) {
				t.Fatalf("errors.As failed for %T", tc.err)
			}
			if appErr.Status != tc.wantStatus || appErr.Code != tc.wantCode || appErr.Message != tc.wantMsg {
				t.Fatalf("AppError = %+v, want status=%d code=%q msg=%q", appErr, tc.wantStatus, tc.wantCode, tc.wantMsg)
			}
		})
	}
}

func TestErrorsIsAndAsSemantics(t *testing.T) {
	base := Conflict("账户已归档")
	wrapped := fmt.Errorf("post ledger entry: %w", base)

	if !errors.Is(wrapped, base) {
		t.Fatalf("errors.Is(wrapped, base) = false, want true")
	}
	if errors.Is(wrapped, Conflict("账户已归档")) {
		t.Fatalf("distinct *AppError instances should not match via errors.Is")
	}
	if errors.Is(wrapped, errors.New("other")) {
		t.Fatalf("unrelated error should not match via errors.Is")
	}

	var target *AppError
	if !errors.As(wrapped, &target) {
		t.Fatalf("errors.As(wrapped, &target) = false, want true")
	}
	if target.Status != http.StatusConflict || target.Code != "409" || target.Message != "账户已归档" {
		t.Fatalf("unwrapped AppError = %+v, want 409/账户已归档", target)
	}

	var unrelated *AppError
	if errors.As(errors.New("plain error"), &unrelated) {
		t.Fatalf("errors.As should return false for non-AppError")
	}
}
