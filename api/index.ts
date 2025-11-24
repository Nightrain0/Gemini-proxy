export const config = {
  runtime: 'edge',
};

const UPSTREAM_URL = 'https://generativelanguage.googleapis.com';
const GEMINI_OPENAI_PREFIX = '/v1beta/openai';

export default async function handler(req: Request) {
  const url = new URL(req.url);

  // 1. 处理 CORS 预检请求 (OPTIONS)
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

  // 2. 健康检查 (当访问根路径或 /api/index 时)
  // 注意：由于我们在 vercel.json 中将所有流量都导向这里，需要判断实际路径
  if (url.pathname === '/' || url.pathname === '/api' || url.pathname === '/api/index') {
    return new Response(JSON.stringify({
        status: 'ok',
        message: 'Gemini Proxy is running. Point your client to /v1/chat/completions',
        current_path: url.pathname
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    // 3. 路径映射逻辑
    // 目标是将用户的请求 (如 /v1/chat/completions) 映射到 Google 的 /v1beta/openai/chat/completions
    let targetPath = url.pathname;

    // 移除 Vercel 可能添加的前缀 /api/index (如果 rewrite 导致路径变化)
    if (targetPath.startsWith('/api/index')) {
        targetPath = targetPath.replace('/api/index', '');
    }

    // 处理标准 OpenAI 路径 /v1/xxx
    if (targetPath.startsWith('/v1/')) {
       targetPath = GEMINI_OPENAI_PREFIX + targetPath.substring(3); // 移除 /v1，保留后续部分
    } 
    // 处理省略了 v1 的情况 /chat/completions
    else if (targetPath.startsWith('/chat/')) {
       targetPath = GEMINI_OPENAI_PREFIX + '/chat/' + targetPath.substring(6);
    }
    // 如果路径没有被处理，默认尝试直接拼接
    else if (!targetPath.startsWith(GEMINI_OPENAI_PREFIX)) {
       // 兜底策略：假设它是 v1 路径的一部分
       targetPath = GEMINI_OPENAI_PREFIX + targetPath;
    }

    // 构建最终 URL
    const targetUrl = new URL(targetPath + url.search, UPSTREAM_URL);

    // 4. 处理 Headers
    const headers = new Headers(req.headers);
    headers.delete('host');
    headers.delete('content-length');
    headers.delete('connection');
    headers.delete('accept-encoding');
    headers.delete('x-vercel-id');
    headers.delete('x-forwarded-for');

    // 处理 API Key
    const envKey = process.env.GEMINI_API_KEY;
    if (envKey && !headers.get('Authorization')) {
      headers.set('Authorization', `Bearer ${envKey}`);
    }

    // 5. 发起请求
    console.log(`Proxying: ${req.method} ${url.pathname} -> ${targetUrl.toString()}`);
    
    const upstreamResponse = await fetch(targetUrl.toString(), {
      method: req.method,
      headers: headers,
      body: req.method !== 'GET' && req.method !== 'HEAD' ? req.body : null,
      redirect: 'follow',
    });

    // 6. 返回响应
    const responseHeaders = new Headers(upstreamResponse.headers);
    responseHeaders.set('Access-Control-Allow-Origin', '*');

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });

  } catch (error: any) {
    console.error('Proxy Error:', error);
    return new Response(JSON.stringify({ 
        error: error.message, 
        detail: 'Internal Proxy Error' 
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
