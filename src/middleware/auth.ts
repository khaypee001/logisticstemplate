import { Request, Response, NextFunction } from 'express';
import { verifySupabaseToken } from '../lib/supabase-admin.ts';

export interface AuthRequest extends Request {
  user?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    name: string;
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ ok: false, error: 'Unauthorized: Missing token' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
    const claims = await verifySupabaseToken(token);
    req.user = claims;
    next();
  } catch (error) {
    console.error('Error verifying Supabase token:', error);
    return res.status(401).json({ ok: false, error: 'Unauthorized: Invalid token' });
  }
};
