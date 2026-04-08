# SSL & Iframe Setup for MoonStream

To successfully embed the Apollo/Sunshine Admin dashboard into the portal, both the portal and Apollo must be served over HTTPS. Because browsers are strict about cross-origin and security headers, the portal's backend now handles body rewriting and header stripping.

## Option 1: Using Caddy (Recommended)

Caddy can automatically manage trusted local certificates for you.

1.  **Install Caddy** (if not already installed).
2.  Open a terminal in this project directory.
3.  Run: `caddy trust` (This allows Caddy to trust its own local certificates).
4.  Run: `caddy run` (This uses the provided `Caddyfile`).
5.  Access the portal at: **`https://localhost`**

## Option 2: Using mkcert

If you prefer to use `mkcert` (as mentioned in the project objectives):

1.  **Install mkcert**: `choco install mkcert` or `brew install mkcert`.
2.  **Setup CA**: `mkcert -install`
3.  **Generate Certs**:
    ```bash
    mkcert -cert-file cert.pem -key-file key.pem localhost 127.0.0.1
    ```
4.  **Update Caddyfile** to use these certs:
    Add `tls cert.pem key.pem` inside the `localhost { ... }` block.

## Troubleshooting the Admin Iframe

If the Apollo Admin section still shows a "Connection Refused" or security error:
- Ensure Apollo/Sunshine is actually running.
- Visit `https://localhost:47990` (Sunshine's default port) directly in a new tab first to accept the certificate if not using Caddy/mkcert.
- The portal's backend proxy will handle stripping security headers like `X-Frame-Options` and `Content-Security-Policy`.
