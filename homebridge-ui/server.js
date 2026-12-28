'use strict';

const {
  createAuthorizationRequest,
  exchangeAuthorizationCode,
  getAuthorizationContinuationUrl,
} = require('../src/myq-auth');

const AUTHORIZATION_LIFETIME_MS = 10 * 60 * 1000;
const MAX_CALLBACK_LENGTH = 8192;

async function startServer() {
  const { HomebridgePluginUiServer, RequestError } = await import('@homebridge/plugin-ui-utils');

  class MyQUiServer extends HomebridgePluginUiServer {
    constructor() {
      super();
      this.authorization = null;
      this.authorizationExpiresAt = 0;

      this.onRequest('/start', this.startAuthorization.bind(this));
      this.onRequest('/complete', this.completeAuthorization.bind(this));
      this.ready();
    }

    startAuthorization() {
      this.authorization = createAuthorizationRequest();
      this.authorizationExpiresAt = Date.now() + AUTHORIZATION_LIFETIME_MS;
      return { url: this.authorization.url, expiresInSeconds: AUTHORIZATION_LIFETIME_MS / 1000 };
    }

    async completeAuthorization(payload = {}) {
      if (!this.authorization || Date.now() > this.authorizationExpiresAt) {
        this.authorization = null;
        throw new RequestError('Your sign-in session expired. Start a new MyQ sign-in.', { status: 400 });
      }

      const callbackUrl = typeof payload.callbackUrl === 'string' ? payload.callbackUrl.trim() : '';
      if (!callbackUrl || callbackUrl.length > MAX_CALLBACK_LENGTH) {
        throw new RequestError('Paste the complete MyQ callback URL from your browser address bar.', { status: 400 });
      }

      try {
        const continuationUrl = getAuthorizationContinuationUrl(callbackUrl);
        if (continuationUrl) return { continuationUrl };

        const refreshToken = await exchangeAuthorizationCode(callbackUrl, this.authorization);
        this.authorization = null;
        this.authorizationExpiresAt = 0;
        return { refreshToken };
      } catch (error) {
        throw new RequestError(error.message, { status: 400 });
      }
    }
  }

  return new MyQUiServer();
}

startServer().catch((error) => {
  console.error('Unable to start MyQ configuration UI server:', error.message);
  process.exitCode = 1;
});
