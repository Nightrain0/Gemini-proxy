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
        usage: 'Point your OpenAI client to /v1',
        supported_models_hint: 'Try using gemini-1.5-flash or gemini-1.5-pro'
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    // 3. 稳健的路径解析 (Regex)
    // 无论前缀是什么 (如 /api/index/v1... 或 /v1...), 只要包含 /v1/ 或 /chat/ 就提取出来
    let googlePath = '';
    const path = url.pathname;

    // 匹配 /v1/ 后面的内容
    const v1Match = path.match(/\/v1\/(.+)/);
    // 匹配 /chat/ 后面的内容 (容错)
    const chatMatch = path.match(/\/chat\/(.+)/);

    if (v1Match) {
        googlePath = `${GEMINI_OPENAI_PREFIX}/${v1Match[1]}`;
    } else if (chatMatch) {
        googlePath = `${GEMINI_OPENAI_PREFIX}/chat/${chatMatch[1]}`;
    } else {
        // 如果实在匹配不到，尝试默认处理，防止某些特殊客户端路径
        // 比如直接请求 /models
        if (path.endsWith('/models')) {
            googlePath = `${GEMINI_OPENAI_PREFIX}/models`;
        } else {
             throw new Error(`Invalid path: ${path}. Must contain /v1/ or /chat/`);
        }
    }

    const targetUrl = new URL(googlePath + url.search, UPSTREAM_URL);

    // 4. Headers 处理
    const headers = new Headers(req.headers);
    headers.delete('host');
    headers.delete('content-length');
    headers.delete('connection');
    headers.delete('accept-encoding'); // 禁用压缩以防止透传解码问题
    headers.delete('x-vercel-id');
    
    const envKey = process.env.GEMINI_API_KEY;
    if (envKey && !headers.get('Authorization')) {
      headers.set('Authorization', `Bearer ${envKey}`);
    }

    // 5. 发起请求
    console.log(`Proxying: ${req.method} ${path} -> ${targetUrl.toString()}`);
    
    const upstreamResponse = await fetch(targetUrl.toString(), {
      method: req.method,
      headers: headers,
      body: req.method !== 'GET' && req.method !== 'HEAD' ? req.body : null,
    });

    // 6. 错误处理增强
    // 如果上游返回错误，尝试读取 body 并返回给客户端以便调试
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
