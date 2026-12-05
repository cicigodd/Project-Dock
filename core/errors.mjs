// Map raw Node/system errors to friendly Chinese text; keep our own business messages as-is.
const CODE_MESSAGES = {
  ENOENT: (e) => `文件或目录不存在${e.path ? `：${e.path}` : ''}`,
  EACCES: (e) => `没有访问权限${e.path ? `：${e.path}` : ''}`,
  EPERM: (e) => `没有操作权限${e.path ? `：${e.path}` : ''}，请关闭占用的程序后重试`,
  EBUSY: (e) => `文件被占用${e.path ? `：${e.path}` : ''}，请关闭占用的程序后重试`,
  ENOTEMPTY: (e) => `目录非空${e.path ? `：${e.path}` : ''}`,
  EEXIST: (e) => `文件已存在${e.path ? `：${e.path}` : ''}`,
  ENOSPC: () => '磁盘空间不足',
  EADDRINUSE: (e) => `端口${e.port ? ` ${e.port}` : ''} 已被占用`,
  ECONNREFUSED: () => '目标服务未启动或拒绝连接',
  ECONNRESET: () => '网络连接中断，请重试',
  ETIMEDOUT: () => '网络连接超时，请检查网络或镜像源',
  ENOTFOUND: () => '无法解析下载地址，请检查网络或镜像源',
  EAI_AGAIN: () => '网络不可用，请检查网络'
};

export function friendlyError(err, fallback = '操作失败，请重试') {
  if (!err) return fallback;
  const code = err.code || err.cause?.code;
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code](err.cause?.code === code && !err.code ? err.cause : err);
  if (err.name === 'AbortError') return '操作已取消';
  const msg = String(err.message || err || '').trim();
  if (!msg) return fallback;
  if (msg === 'fetch failed') return '网络连接失败，请检查网络或镜像源';
  // Contains Chinese -> our own business message, trust it
  if (/[\u4e00-\u9fa5]/.test(msg)) return msg;
  return fallback;
}
