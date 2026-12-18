// 本应用的错误：code 给程序和 Agent 看，message 是给人看的中文。网页 API 返回 { error, message }，MCP 返回「code: message」。
export class AppError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
