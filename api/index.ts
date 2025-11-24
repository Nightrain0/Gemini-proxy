export const config = {
  runtime: 'edge',
};

const UPSTREAM_URL = 'https://generativelanguage.googleapis.com';
const GEMINI_OPENAI_PREFIX = '/v1beta/openai';

export default async function handler(req: Request) {
  const url = new URL(req.url);

  // 1. CORS 处理
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
      },
    });
  }

  // 2. 健康检查
  if (url.pathname === '/' || url.pathname === '/api/index') {
    return new Response(JSON.stringify({
        status: 'ok',
        message: 'Gemini Proxy is running.',
        usage: 'Supports both OpenAI (/v1/...) and Native Gemini (/v1beta/...) paths.'
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    let googlePath = '';
    const path = url.pathname;

    // 3. 路由逻辑 (核心修改)
    
    // Case A: 原生 Google API 请求 (修复报错的关键)
    // 你的客户端发送的是 /v1beta/models/...，这里直接透传，不做 OpenAI 转换
    if (path.startsWith('/v1beta')) {
        googlePath = path;
    } 
    // Case B: OpenAI 兼容请求 (以 /v1 或 /chat 开头)
    // 这里将 /v1/chat/completions 映射到 Google 的兼容层
    else {
        const v1Match = path.match(/\/v1\/(.+)/);
        const chatMatch = path.match(/\/chat\/(.+)/);

        if (v1Match) {
            googlePath = `${GEMINI_OPENAI_PREFIX}/${v1Match[1]}`;
        } else if (chatMatch) {
            googlePath = `${GEMINI_OPENAI_PREFIX}/chat/${chatMatch[1]}`;
        } else if (path.endsWith('/models')) {
            googlePath = `${GEMINI_OPENAI_PREFIX}/models`;
        } else {
             // 如果既不是 v1beta 也不是 v1/chat，才抛出路径错误
             throw new Error(`Invalid path: ${path}. Request must start with /v1/ (OpenAI) or /v1beta/ (Native Gemini)`);
        }
    }

    const targetUrl = new URL(googlePath + url.search, UPSTREAM_URL);

    // 4. Headers 处理
    const headers = new Headers(req.headers);
    headers.delete('host');
    headers.delete('content-length');
    headers.delete('connection');
    headers.delete('accept-encoding');
    headers.delete('x-vercel-id');
    
    // 自动注入 API Key (如果客户端没传)
    const envKey = process.env.GEMINI_API_KEY;
    // 检查 Authorization 头或 URL 参数 key
    if (envKey && !headers.get('Authorization') && !url.searchParams.has('key')) {
      headers.set('Authorization', `Bearer ${envKey}`);
    }

    // 5. 发起请求
    console.log(`Proxying: ${req.method} ${path} -> ${targetUrl.toString()}`);
    
    const upstreamResponse = await fetch(targetUrl.toString(), {
      method: req.method,
      headers: headers,
      body: req.method !== 'GET' && req.method !== 'HEAD' ? req.body : null,
    });

    // 6. 错误透传 (方便调试)
    if (!upstreamResponse.ok) {
        const errorText = await upstreamResponse.text();
        console.error(`Upstream Error ${upstreamResponse.status}:`, errorText);
        return new Response(errorText, {
            status: upstreamResponse.status,
            headers: { 'Content-Type': 'application/json' }
        });
    }

    // 7. 正常响应
    const responseHeaders = new Headers(upstreamResponse.headers);
    responseHeaders.set('Access-Control-Allow-Origin', '*');

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });

  } catch (error: any) {
    console.error('Proxy Internal Error:', error);
    return new Response(JSON.stringify({ 
        error: 'Proxy Internal Error', 
        message: error.message 
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
