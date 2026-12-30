import { Router } from 'express';
import type { Request, Response } from 'express';
import { authenticateJWT, generateSessionToken, passport, SESSION_EXPIRY_MS, verifySessionToken } from '../Workers/Authentication-JWT.ts';
import type { UserProfile } from '../Workers/Authentication-JWT.ts';
import { sealGmailTokens } from '../Workers/gmail-token.ts';
import { saveGmailConnection } from '../Workers/gmail-watch.ts';

/** Sign-in, session and setup status. */
const router = Router();

// 1. Google OAuth Initiation Route
router.get(
  '/auth/google',
  passport.authenticate('google', {
    scope: ['profile', 'email'],
    prompt: 'consent',
    accessType: 'offline',
  })
);

// Request Gmail read-only access only when the user chooses to connect Gmail.
router.get(
  '/auth/google/connect',
  authenticateJWT,
  (req: Request, res: Response, next) => {
    res.cookie('oauth_intent', 'gmail_connect', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 10 * 60 * 1000,
    });
    passport.authenticate('google', {
      scope: ['profile', 'email', 'https://www.googleapis.com/auth/gmail.readonly'],
      prompt: 'consent',
      accessType: 'offline',
    })(req, res, next);
  },
);

// 2. Google OAuth Callback Route
router.get(
  '/auth/google/callback',
  passport.authenticate('google', {
    session: false,
    failureRedirect: '/?error=google_auth_failed',
  }),
  async (req: Request, res: Response) => {
    const googleUser = req.user as UserProfile;
    const isGmailConnection = req.cookies.oauth_intent === 'gmail_connect';
    const appUser = isGmailConnection ? verifySessionToken(req.cookies.session_token) : null;

    if (!isGmailConnection) {
      const token = generateSessionToken(googleUser);
      // Set HttpOnly session cookie valid for 90 days (3 months)
      res.cookie('session_token', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        maxAge: SESSION_EXPIRY_MS,
        sameSite: 'lax',
      });
    }

    if (isGmailConnection && !appUser) {
      res.clearCookie('oauth_intent');
      res.redirect('/?error=session_expired');
      return;
    }

    if (isGmailConnection && appUser && googleUser.gmailAccessToken) {
      const gmailTokens = { accessToken: googleUser.gmailAccessToken, refreshToken: googleUser.gmailRefreshToken, connectedAt: Date.now() };
      res.cookie(
        'gmail_connection',
        sealGmailTokens(gmailTokens),
        {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          maxAge: SESSION_EXPIRY_MS,
          sameSite: 'lax',
        },
      );
      try { await saveGmailConnection(appUser.email.toLowerCase(), gmailTokens, googleUser.email.toLowerCase()); }
      catch (error) { console.warn('[Gmail watch] Setup failed:', error instanceof Error ? error.message : error); }
    }
    res.clearCookie('oauth_intent');

    res.redirect(isGmailConnection ? '/dashboard?gmail=connected' : '/dashboard');
  }
);

// 3. Logout Route
router.get('/auth/logout', (_req: Request, res: Response)=> {
  res.clearCookie('session_token');
  res.clearCookie('gmail_connection');
  res.redirect('/?auth_status=logged_out');
});

// Protected endpoint to fetch current user session
router.get('/api/me', authenticateJWT, (req: Request, res: Response) => {
  const user = req.user!;
  const nowInSeconds = Math.floor(Date.now() / 1000);
  const secondsRemaining = user.exp ? user.exp - nowInSeconds : 0;
  const daysRemaining = (secondsRemaining / (24 * 60 * 60)).toFixed(2);

  res.json({
    authenticated: true,
    user,
    sessionMetadata: {
      expiryDuration: '3 Months (90 Days)',
      issuedAt: user.iat ? new Date(user.iat * 1000).toISOString() : null,
      expiresAt: user.exp ? new Date(user.exp * 1000).toISOString() : null,
      secondsRemaining,
      daysRemaining: `${daysRemaining} days`,
    },
  });
});

// Public status route to report environment setup status
router.get('/api/status', (_req: Request, res: Response) => {
  const googleConfigured = Boolean(
    process.env.GOOGLE_CLIENT_ID && !process.env.GOOGLE_CLIENT_ID.includes('your_google_client_id')
  );
  res.json({
    googleConfigured,
    sessionExpiryDuration: '90 Days (3 Months)',
    jwtSecretConfigured: Boolean(process.env.JWT_SECRET),
  });
});

export default router;
