package errs

type AppError struct {
	Status        int
	Code, Message string
}

func (e *AppError) Error() string { return e.Message }
func BadRequest(s string) error   { return &AppError{400, "400", s} }
func Unauthorized(s string) error { return &AppError{401, "401", s} }
func Forbidden(s string) error    { return &AppError{403, "403", s} }
func NotFound(s string) error     { return &AppError{404, "404", s} }
func Conflict(s string) error        { return &AppError{409, "409", s} }
func TooManyRequests(s string) error { return &AppError{429, "429", s} }
func Internal(s string) error        { return &AppError{500, "500", s} }
func Invalid() error              { return BadRequest("请求参数无效") }
