// Only locally written messages may cross the server boundary.
export class RequestError extends Error {
  constructor(status,message) { super(message); this.status = status; }
}

export function publicError(error,fallback='绘境服务端处理失败，请检查服务器日志') {
  if (error instanceof RequestError) return error;
  switch (error?.code) {
    case 'ENOSPC': case 'EDQUOT':
      return new RequestError(507,'酒馆服务器存储空间或磁盘配额不足');
    case 'EACCES': case 'EPERM': case 'EROFS':
      return new RequestError(500,'酒馆服务器没有文件访问权限或目录只读');
    case 'ENOTDIR': case 'EISDIR':
      return new RequestError(500,'酒馆服务器存储目录配置异常');
    default:
      return new RequestError(500,fallback);
  }
}

export function upstreamConnectionError(error,signal) {
  const code = error?.cause?.code || error?.code;
  if (signal?.aborted || error?.name==='TimeoutError' || ['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code)) {
    return new RequestError(504,'等待生图服务响应超时');
  }
  if (code==='ENOTFOUND' || code==='EAI_AGAIN') return new RequestError(502,'无法解析生图服务域名，请检查地址或 DNS');
  if (code==='ECONNREFUSED') return new RequestError(502,'生图服务拒绝连接，请检查地址和端口');
  if (code==='ECONNRESET' || code==='UND_ERR_SOCKET') return new RequestError(502,'生图服务连接中断，请稍后重试');
  return new RequestError(502,'酒馆服务器无法连接生图服务，请检查地址和网络');
}
