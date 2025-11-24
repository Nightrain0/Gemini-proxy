export const config = {
  runtime: 'edge', // 使用 Edge Runtime 降低延迟
};

// Google Gemini 的 OpenAI 兼容 API 基础地址
const UPSTREAM_URL = 'https://generativelanguage.googleapis.com';
const GEMINI_OPENAI_PREFIX = '/v1beta/openai';

export default async function handler(req: Request) {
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

  const url = new URL(req.url);

  // 2. 首页健康检查
  if (url.pathname === '/' || url.pathname === '/api/index') {
    return new Response('Gemini Proxy is running. Point your OpenAI client to /v1/chat/completions', {
      status: 200,
    });
  }

  try {
    // 3. 构建上游 URL
    // Google Gemini 的 OpenAI 兼容端点通常为 /v1beta/openai/chat/completions
    // 我们需要将传入的 /v1/xxx 映射到 /v1beta/openai/xxx
    
    let targetPath = url.pathname;
    
    // 修正 Vercel rewrite 带来的路径问题，如果在根路径
    if (targetPath === '/api/index') {
        targetPath = '/v1/chat/completions';
    }

    // 简单的路径修复和映射逻辑
    if (targetPath.startsWith('/v1/')) {
       // 将 /v1/ 替换为 /v1beta/openai/
       targetPath = GEMINI_OPENAI_PREFIX + targetPath.substring(3);
    } else if (targetPath.startsWith('/chat/')) {
       // 容错：如果客户端只发送了 /chat/completions
       targetPath = GEMINI_OPENAI_PREFIX + '/chat/' + targetPath.substring(6);
    } else if (!targetPath.startsWith(GEMINI_OPENAI_PREFIX)) {
       // 如果不是 /v1 开头，也不是已经正确的路径，默认尝试修正为 /v1 请求进行处理
       // 这里假设未匹配路径都映射到 /v1beta/openai 下
       targetPath = GEMINI_OPENAI_PREFIX + targetPath; 
    }

    const targetUrl = new URL(targetPath + url.search, UPSTREAM_URL);

    // 4. 处理 Headers
    const headers = new Headers(req.headers);
    headers.delete('host');
    headers.delete('content-length');
    headers.delete('connection');
    headers.delete('accept-encoding');
    
    // 5. 处理认证
    // Google 需要 API Key 在 Authorization 头或 key 参数中
    // 客户端通常发送 Authorization: Bearer sk-xxx
    // 如果 Vercel 环境变量中设置了 GEMINI_API_KEY，且客户端未传 Key，则自动注入
    const envKey = process.env.GEMINI_API_KEY;
    if (envKey && !headers.get('Authorization')) {
      headers.set('Authorization', `Bearer ${envKey}`);
    }
    // 注意：如果客户端传的是 OpenAI 格式的 sk-xxx，Google 可能会报错，
    // 客户端必须传真实的 Gemini API Key，或者完全依赖服务端的环境变量。

    // 6. 发起请求
    const upstreamResponse = await fetch(targetUrl.toString(), {
      method: req.method,
      headers: headers,
      body: req.method !== 'GET' && req.method !== 'HEAD' ? req.body : null,
      redirect: 'follow',
    });

    // 7. 设置响应头
    const responseHeaders = new Headers(upstreamResponse.headers);
    responseHeaders.set('Access-Control-Allow-Origin', '*');
    
    // 8. 返回流式响应
    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });

  } catch (error: any) {
    console.error('Gemini Proxy Error:', error);
    return new Response(JSON.stringify({ error: error.message || 'Internal Proxy Error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}