from server.ghost_api.models import Failure

STATUS = {"BAD_REQUEST": 400, "UNAUTHORIZED": 401, "UNAVAILABLE": 503, "TIMEOUT": 504, "INTERNAL": 500}


class ApiError(Exception):
    """클라이언트에 Failure로 돌려줄 오류. message에 요청 내용이나 예외 원문을 넣지 않는다."""

    def __init__(self, code: str, message: str, retryable: bool = False):
        super().__init__(code)
        self.status = STATUS[code]
        self.failure = Failure(code=code, message=message, retryable=retryable)


def bad_request(message: str = "요청 형식이 올바르지 않습니다.") -> ApiError:
    return ApiError("BAD_REQUEST", message)


def unavailable(message: str) -> ApiError:
    return ApiError("UNAVAILABLE", message, retryable=True)
