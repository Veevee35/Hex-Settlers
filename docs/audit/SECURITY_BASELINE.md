# SECURITY BASELINE

Review boundaries include host-gated admin assets and APIs, Cloudflare origin secret, real client IP, password throttles, Turnstile, MFA, OAuth callback state, private WebSocket views, replay, reconnect, and asset extraction. Tests cover each area to different degrees. The R2 bridge retries writes but concurrent snapshots can race. Bootstrap parses JSON without validating the account structure. Protect raw snapshots as credentials. No live account access or external traffic testing.
