-- Purpose-bound OAuth anti-CSRF state and bounded device credentials. Existing tables retained.
ALTER TYPE "AuthChallengePurpose" ADD VALUE 'META_OAUTH_STATE';
ALTER TABLE extension_devices ADD COLUMN token_expires_at TIMESTAMPTZ(3) NOT NULL DEFAULT (now() + interval '30 days');
