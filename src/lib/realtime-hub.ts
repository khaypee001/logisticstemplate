import crypto from 'crypto';
import type { IncomingMessage } from 'http';
import type { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { eq } from 'drizzle-orm';
import { db, schema } from '../db/index.ts';
import { verifySupabaseToken, getSupabaseCredentials } from './supabase-admin.ts';

const BOOTSTRAP_ADMIN_EMAILS = new Set(['petarh225@gmail.com', 'peterarnold370@gmail.com']);
const BOOTSTRAP_ADMIN_UID = 'eQbKunwSRzLN16KK33PRQmMnqBD3';

export interface NotificationRecord {
  id?: number;
  notificationId: string;
  customerUid: string;
  title: string;
  message: string;
  read: boolean;
  packageCode: string | null;
  createdAt: Date | string;
}

interface WsClientEntry {
  ws: WebSocket;
  uid: string;
  email: string;
  isAdmin: boolean;
  authenticated: boolean;
  isPublicOnly: boolean;
  isAlive: boolean;
}

declare global {
  var _swiftmoveWsClients: Set<WsClientEntry> | undefined;
  var _swiftmoveWsAttached: boolean | undefined;
}

function getWsClients(): Set<WsClientEntry> {
  if (!globalThis._swiftmoveWsClients) {
    globalThis._swiftmoveWsClients = new Set<WsClientEntry>();
  }
  return globalThis._swiftmoveWsClients;
}

export async function isUserAdmin(uid: string, email: string): Promise<boolean> {
  const normEmail = (email || '').trim().toLowerCase();
  if (BOOTSTRAP_ADMIN_EMAILS.has(normEmail) || uid === BOOTSTRAP_ADMIN_UID) {
    return true;
  }
  try {
    const adminRows = await db.select().from(schema.admins).where(eq(schema.admins.uid, uid)).limit(1);
    if (adminRows.length > 0 && adminRows[0].role === 'admin') return true;
    if (normEmail) {
      const adminByEmail = await db.select().from(schema.admins).where(eq(schema.admins.email, normEmail)).limit(1);
      if (adminByEmail.length > 0 && adminByEmail[0].role === 'admin') return true;
    }
    const userRows = await db.select().from(schema.users).where(eq(schema.users.uid, uid)).limit(1);
    if (userRows.length > 0 && userRows[0].role === 'admin') return true;
  } catch {
    // Non-blocking fallback
  }
  return false;
}

function broadcastToLocalWebSockets(notification: NotificationRecord) {
  const clients = getWsClients();
  if (clients.size === 0) return;

  const isAdminNotif = notification.customerUid === '__ADMIN__';
  const payload = JSON.stringify({
    type: 'notification:created',
    audience: isAdminNotif ? 'admin' : 'customer',
    targetUid: notification.customerUid,
    notification,
  });

  for (const client of clients) {
    if (client.ws.readyState !== WebSocket.OPEN || !client.authenticated) continue;
    if (isAdminNotif) {
      if (client.isAdmin) {
        try {
          client.ws.send(payload);
        } catch {
          // Ignore broken socket
        }
      }
    } else if (client.uid === notification.customerUid) {
      try {
        client.ws.send(payload);
      } catch {
        // Ignore broken socket
      }
    }
  }
}

async function broadcastViaSupabaseRealtime(notification: NotificationRecord) {
  const { url, anonKey } = getSupabaseCredentials();
  if (!url || !anonKey) return;

  const isAdminNotif = notification.customerUid === '__ADMIN__';
  try {
    await fetch(`${url.replace(/\/$/, '')}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          {
            topic: 'swiftmove-notifications',
            event: 'notification:created',
            payload: {
              notificationId: notification.notificationId,
              audience: isAdminNotif ? 'admin' : 'customer',
              targetUid: notification.customerUid,
              title: notification.title,
            },
          },
        ],
      }),
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    // Best-effort serverless realtime wake-up
  }
}

export async function createAndBroadcastNotification(input: {
  customerUid: string;
  title: string;
  message: string;
  packageCode?: string | null;
}): Promise<NotificationRecord | null> {
  if (!input.customerUid) return null;

  const notificationId = `notif-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date();
  const values = {
    notificationId,
    customerUid: input.customerUid,
    title: String(input.title || 'SwiftMove Update').slice(0, 180),
    message: String(input.message || '').slice(0, 600),
    packageCode: input.packageCode ? String(input.packageCode).slice(0, 64) : null,
    read: false,
  };

  let saved: NotificationRecord = {
    ...values,
    createdAt: now.toISOString(),
  };

  try {
    const inserted = await db.insert(schema.notifications).values(values).returning();
    if (inserted && inserted[0]) {
      saved = inserted[0];
    }
  } catch (err) {
    console.error('Notification DB insert error:', err);
    return null;
  }

  broadcastToLocalWebSockets(saved);
  // Fire serverless Supabase Realtime broadcast in background (non-blocking)
  void broadcastViaSupabaseRealtime(saved);

  return saved;
}

export function broadcastSiteStatsUpdated(content: Record<string, any> | null) {
  if (!content) return;
  const clients = getWsClients();
  const payload = JSON.stringify({
    type: 'stats:updated',
    content,
  });

  for (const client of clients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    try {
      client.ws.send(payload);
    } catch {
      // Ignore broken socket
    }
  }

  const { url, anonKey } = getSupabaseCredentials();
  if (url && anonKey) {
    void fetch(`${url.replace(/\/$/, '')}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          {
            topic: 'swiftmove-notifications',
            event: 'stats:updated',
            payload: content,
          },
        ],
      }),
      signal: AbortSignal.timeout(2500),
    }).catch(() => {});
  }
}

export function attachRealtimeWebSocketServer(httpServer: HttpServer) {
  if (globalThis._swiftmoveWsAttached) return;
  globalThis._swiftmoveWsAttached = true;

  const wss = new WebSocketServer({ noServer: true });
  const clients = getWsClients();

  const authenticateSocket = async (ws: WebSocket, token: string): Promise<WsClientEntry | null> => {
    try {
      const claims = await verifySupabaseToken(token);
      const adminFlag = await isUserAdmin(claims.uid, claims.email);
      const entry: WsClientEntry = {
        ws,
        uid: claims.uid,
        email: claims.email || '',
        isAdmin: adminFlag,
        authenticated: true,
        isPublicOnly: false,
        isAlive: true,
      };
      clients.add(entry);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'auth:ok',
            uid: entry.uid,
            isAdmin: entry.isAdmin,
          })
        );
      }
      return entry;
    } catch {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'auth:error', error: 'Invalid session token' }));
        ws.close(4001, 'Unauthorized');
      }
      return null;
    }
  };

  wss.on('connection', async (ws: WebSocket, req: IncomingMessage) => {
    let activeEntry: WsClientEntry | null = null;

    ws.on('pong', () => {
      if (activeEntry) activeEntry.isAlive = true;
    });

    try {
      const url = new URL(req.url || '/ws/notifications', 'http://localhost');
      const queryToken = url.searchParams.get('token');
      if (queryToken) {
        activeEntry = await authenticateSocket(ws, queryToken);
      }
    } catch {
      // Wait for auth or subscribe:public message
    }

    const authTimeout = setTimeout(() => {
      if (!activeEntry && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 10000);

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'subscribe:public') {
          clearTimeout(authTimeout);
          if (!activeEntry) {
            activeEntry = {
              ws,
              uid: '',
              email: '',
              isAdmin: false,
              authenticated: false,
              isPublicOnly: true,
              isAlive: true,
            };
            clients.add(activeEntry);
          }
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'public:ok' }));
          }
          return;
        }
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          if (activeEntry) clients.delete(activeEntry);
          activeEntry = await authenticateSocket(ws, msg.token.trim());
          if (activeEntry) clearTimeout(authTimeout);
          return;
        }
        if (msg.type === 'ping') {
          if (activeEntry) activeEntry.isAlive = true;
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pong' }));
          }
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (activeEntry) {
        clients.delete(activeEntry);
        activeEntry = null;
      }
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      if (activeEntry) {
        clients.delete(activeEntry);
        activeEntry = null;
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.isAlive || client.ws.readyState !== WebSocket.OPEN) {
        clients.delete(client);
        try {
          client.ws.terminate();
        } catch {
          // Ignore
        }
        continue;
      }
      client.isAlive = false;
      try {
        client.ws.ping();
      } catch {
        clients.delete(client);
      }
    }
  }, 30000);
  heartbeat.unref();

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws/notifications') {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });
}
