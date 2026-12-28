# Homebridge MyQ Cloud

A Homebridge dynamic platform plugin for MyQ residential garage door openers. It discovers openers from every account returned by MyQ, exposes each as a HomeKit Garage Door Opener, polls cloud state, and sends the MyQ open and close commands.

## MyQ authentication status and required credential

MyQ does not publish a supported residential cloud API. This plugin follows the endpoints, OAuth parameters, and device families used by the community-maintained [bvdcode Home Assistant MyQ integration](https://github.com/bvdcode/home-assistant-myq). MyQ uses OAuth 2.0 authorization code with PKCE for sign-in, then a refresh token for ongoing access. MyQ may change or restrict these undocumented endpoints without notice; authorization may also be rate-limited or revoked.

The plugin accepts an **OAuth refresh token** for ongoing access. The preferred way to obtain one is the built-in **Sign in with MyQ** panel in Homebridge Config UI X. It opens MyQ's own sign-in page, where you enter your credentials and complete any verification. Your password is never sent to Homebridge or this plugin. MyQ currently redirects to its mobile-app callback URI, so you must copy and paste the final callback URL into the configuration panel. The plugin validates it, exchanges the one-time code on the Homebridge server, and saves the refresh token directly into the plugin configuration. The included command-line helper remains available as a fallback. You can also use an existing token from the referenced Home Assistant integration.

The plugin saves access tokens and any rotated refresh token to `myq-cloud-token.json` in Homebridge's storage directory, using restrictive file permissions. Back up that file securely; a MyQ account can revoke its tokens. If refresh fails, reauthorize with MyQ and replace `refreshToken` in plugin settings.

## Install

For Homebridge installations that use `/var/lib/homebridge` as their plugin directory (including the standard Debian/Ubuntu package setup), install the latest release from the Homebridge server terminal (Node.js 20 or newer):

```sh
cd /tmp
curl -L -o homebridge-myq-cloud-0.7.0.tgz https://github.com/larry0987/homebridge-myq-cloud/releases/download/v0.7.0/homebridge-myq-cloud-0.7.0.tgz
npm install --prefix /var/lib/homebridge/ /tmp/homebridge-myq-cloud-0.7.0.tgz
sudo hb-service restart
```

Then add or configure **Homebridge MyQ Cloud** in Homebridge Config UI X and use **Sign in with MyQ** in the plugin settings. The refresh token is saved automatically. If your Homebridge installation uses a different plugin directory, replace `/var/lib/homebridge/` with that installation's plugin path.

## Browser-based MyQ authentication (recommended)

Open the MyQ Cloud plugin settings in Homebridge Config UI X and select **Sign in with MyQ**. Complete the MyQ login and any email/SMS verification in the browser tab that opens.

MyQ may first redirect to an intermediate `/Account/SignInComplete` page. If the configuration panel detects this, it displays a validated **Continue MyQ sign-in** link. Open that link in the same browser session. The next step may open a blank tab: MyQ's final OAuth redirect uses the mobile-app URI `com.myqops://android`, which desktop browsers may not display as a normal webpage.

**To retrieve the final callback in Microsoft Edge:**

1. Click **Continue MyQ sign-in**. When the new blank tab opens, switch to that tab.
2. Press **F12** to open Developer Tools for the blank tab. Make sure Developer Tools is attached to this new tab, not the Homebridge Config UI tab.
3. Select **Network** and enable **Preserve log**.
4. Reload the blank tab with **Ctrl+R** while Network recording is enabled.
5. Find the request to `/connect/authorize/callback`, select it, and open **Headers**.
6. Under **Response Headers**, find **Location**. Copy its complete value if it begins with `com.myqops://android` and contains `?code=`.
7. Return to Homebridge Config UI X, paste the complete `com.myqops://android?code=...` URL into the callback field, and select **Complete sign-in**.

Do not paste the HTTPS `/connect/authorize/callback` address into the field; that is only the intermediate authorization endpoint. The required value is the final `com.myqops://android` callback URL. The authorization verifier and state remain on the Homebridge server, the one-time code is exchanged server-side, and the refresh token is saved to Homebridge configuration. The token is not written to browser storage or plugin logs.

## Command-line authentication fallback

Run the included helper on a computer with Node.js 20 or newer and internet access. It has no npm dependencies:

```sh
git clone https://github.com/larry0987/homebridge-myq-cloud.git
cd homebridge-myq-cloud
npm run myq:login
```

Open the MyQ authorization link printed by the helper, sign in on MyQ's website, and finish any email/SMS verification. When MyQ redirects, copy the complete URL from the browser address bar and paste it into the waiting terminal prompt. If MyQ displays an intermediate `/Account/SignInComplete` URL, the helper validates its `returnUrl` and prints the approved MyQ Identity continuation URL. Open that URL in the same browser session, allow the redirect to finish, and paste the final `com.myqops://android` callback. The helper checks the OAuth state and issuer, exchanges the one-time code with PKCE, and prints the refresh token. Paste that token into the Homebridge plugin configuration. The helper does not save the token to disk; keep it private and do not share the callback URL or token.

This uses MyQ's undocumented OAuth flow and the shared, obfuscated Firebase App Check profile used by the reference integration. That profile is not tied to your MyQ account; your refresh token and password are never included in the project files. MyQ can change or block this flow without notice. The helper communicates with MyQ Identity and Firebase App Check; it does not send credentials to Home Assistant or to a Homebridge server.

## Configuration

Homebridge Config UI X configuration uses the plugin's platform form. In JSON configuration:

```json
{
  "platform": "MyQCloud",
  "name": "MyQ",
  "refreshToken": "YOUR_MYQ_OAUTH_REFRESH_TOKEN",
  "pollIntervalSeconds": 120,
  "showOfflineDoors": true
}
```

Do not commit this configuration or expose the refresh token in logs. Minimum regular polling interval is one minute; the default is two minutes. A shorter interval can make routine HomeKit status updates arrive sooner, but increases requests to MyQ's cloud service and may make rate limiting more likely. After an accepted open/close command, the plugin checks cloud status after 1, 2, 3, 4, and then every 5 seconds. It keeps this faster polling for at least 30 seconds and up to 60 seconds while waiting for MyQ to report the requested state, then returns to the configured regular interval. HomeKit only reports movement after MyQ confirms it in cloud status.

The plugin retries temporary network and server errors during read-only status requests, honoring MyQ's `Retry-After` response when available. API and token requests have a 20-second timeout. It does not automatically repeat open/close commands. During a service outage, it keeps the last accessory state and reports HTTP status, retry timing, and the last successful poll time in the Homebridge log; debug logging includes successful poll duration. It logs when the MyQ connection recovers.

## Behavior and limitations

- Requires a MyQ residential account with garage openers visible to the official MyQ service. This is a cloud integration; Homebridge needs internet access.
- HomeKit presents cloud-reported open, closed, opening, closing, and stopped states. Unknown status remains unknown, and MyQ offline doors are unavailable to command.
- HomeKit accessory details use MyQ-reported manufacturer, model, model number, hardware serial number, and firmware version when available. When manufacturer/model are absent, recognized MyQ hardware serial prefixes provide a best-effort brand and product fallback; other devices show a generic opener description. Missing serial/firmware values are marked as not reported. Internal MyQ IDs are never presented as hardware serial numbers.
- For virtual garage-door devices, the physical parent hub supplies manufacturer, model, hardware serial number, and firmware when those values are not reported on the virtual door. The virtual door serial remains in use for MyQ commands and accessory identity.
- For virtual garage-door devices, the physical parent hub supplies the hardware manufacturer, model, serial number, and firmware when those values are not reported on the virtual door. The virtual door serial remains in use for MyQ commands and accessory identity.

- Device/account discovery follows MyQ's current `accounts`, `Devices`, and `door_openers/{serial}/{open|close}` API families and API versions. These are private, reverse-engineered interfaces.
- The helper relies on MyQ's browser sign-in for credentials and MFA. It validates MyQ's intermediate sign-in completion redirect and rejects continuation URLs outside MyQ Identity. Camera feeds, standalone lights, and HomeKit sensors are not included.
- Opening or closing a garage door can cause injury or property damage. Keep the doorway clear and maintain the opener's safety sensors. This plugin does not bypass MyQ or opener safety controls.
- Not affiliated with or endorsed by The Chamberlain Group LLC. MyQ, Chamberlain, and LiftMaster are their respective owners' marks.

## Development

Run `npm test` with Node.js 20 or newer. GitHub Actions runs the tests and package checks on Node.js 20, 22, and 24 for each push and pull request. The tests cover state translation, endpoint selection, command polling timing, and transient request handling; cloud account access requires a valid MyQ credential and is not exercised by the local test suite.

