import 'dotenv/config';

export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const rawUrl = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_PROJECT_URL ||
    process.env.PUBLIC_SUPABASE_URL ||
    ''
  ).trim();

  const rawKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  // Strip placeholder values so clients never receive or generate placeholder URLs
  const supabaseUrl = rawUrl.includes('placeholder.supabase.co') ? '' : rawUrl;
  const supabaseAnonKey = rawKey === 'placeholder-key' ? '' : rawKey;

  res.setHeader('Cache-Control', 'no-store');
  if (req.query?.format === 'js') {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    return res
      .status(200)
      .send(`window.__SWIFTMOVE_CONFIG__=${JSON.stringify({ supabaseUrl, supabaseAnonKey })};`);
  }

  return res.status(200).json({
    ok: true,
    supabaseUrl,
    supabaseAnonKey,
  });
}
