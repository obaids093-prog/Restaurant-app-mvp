const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_key_aura_2026';

const app = require('../server');
const { maskPhone, logger } = require('../utils/logger');
const {
  computeJazzCashSecureHash,
  verifyJazzCashSecureHash,
} = require('../services/paymentGatewayService');

const ROOT_DIR = path.resolve(__dirname, '../..');

describe('OWASP Mobile Top 10 (2024) & MASVS Verification Suite', () => {
  describe('M1: Improper Credential Usage', () => {
    it('contains zero hardcoded database URIs, JWT secrets, or gateway salts in mobile client src/', () => {
      const srcDir = path.join(ROOT_DIR, 'src');
      const collectFiles = (dir) =>
        fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) return collectFiles(full);
          return entry.name.endsWith('.js') ? [full] : [];
        });

      const files = collectFiles(srcDir);
      expect(files.length).toBeGreaterThan(10);

      for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        expect(content).not.toMatch(/mongodb\+srv:\/\//i);
        expect(content).not.toMatch(/JAZZCASH_INTEGRITY_SALT|JWT_SECRET\s*=/);
      }
    });
  });

  describe('M5: Insecure Communication', () => {
    it('uses HTTPS for production API URL and upgrades non-local HTTP media URLs', () => {
      const clientCode = fs.readFileSync(path.join(ROOT_DIR, 'src/api/client.js'), 'utf8');
      const imageUtilCode = fs.readFileSync(path.join(ROOT_DIR, 'src/utils/imageUrl.js'), 'utf8');

      expect(clientCode).toMatch(/https:\/\/aura-app-49n0\.onrender\.com/);
      expect(imageUtilCode).toMatch(/url\.replace\('http:\/\/', 'https:\/\/'\)/);
    });
  });

  describe('M6: Inadequate Privacy Controls', () => {
    it('masks phone numbers and redacts sensitive fields in Pino logger', () => {
      expect(maskPhone('03001234567')).toBe('0300***4567');
      expect(logger).toBeDefined();
      const loggerCode = fs.readFileSync(path.join(ROOT_DIR, 'server/utils/logger.js'), 'utf8');
      expect(loggerCode).toContain("'password'");
      expect(loggerCode).toContain("'refreshToken'");
      expect(loggerCode).toContain("censor: '[REDACTED]'");
    });
  });

  describe('M7: Insufficient Binary Protection', () => {
    it('enables Hermes bytecode, R8 minify, resource shrinking, and disables Android allowBackup', () => {
      const appConfig = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'app.json'), 'utf8'));
      expect(appConfig.expo.jsEngine).toBe('hermes');
      expect(appConfig.expo.android.allowBackup).toBe(false);

      const buildPlugin = appConfig.expo.plugins.find(
        (p) => Array.isArray(p) && p[0] === 'expo-build-properties'
      );
      expect(buildPlugin).toBeDefined();
      expect(buildPlugin[1].android.enableMinifyInReleaseBuilds).toBe(true);
      expect(buildPlugin[1].android.enableShrinkResourcesInReleaseBuilds).toBe(true);
    });
  });

  describe('M8: Security Misconfiguration (Strict Production CORS & Headers)', () => {
    it('sets Helmet security headers and rejects unknown web origins when NODE_ENV=production', async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';

      try {
        // Disallowed origin must be rejected in production
        const blockedRes = await request(app)
          .get('/api/health')
          .set('Origin', 'https://evil-attacker.example.com');
        expect(blockedRes.status).toBe(403);
        expect(blockedRes.body.message).toMatch(/CORS/i);

        // Mobile native requests without Origin header remain allowed
        const mobileRes = await request(app).get('/api/health');
        expect(mobileRes.status).toBe(200);
        expect(mobileRes.headers['x-content-type-options']).toBe('nosniff');
        expect(mobileRes.headers['x-frame-options']).toBeDefined();
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });
  });

  describe('M9: Insecure Data Storage', () => {
    it('stores auth tokens in hardware-backed expo-secure-store and migrates legacy AsyncStorage keys', () => {
      const storageCode = fs.readFileSync(path.join(ROOT_DIR, 'src/utils/safeStorage.js'), 'utf8');
      expect(storageCode).toContain("import * as SecureStore from 'expo-secure-store'");
      expect(storageCode).toContain('SecureStore.setItemAsync');
      expect(storageCode).toContain('AsyncStorage.removeItem(key)');
    });
  });

  describe('M10: Weak or Homemade Encryption', () => {
    it('uses standard HMAC-SHA256 signatures with constant-time verification', () => {
      const sample = {
        pp_Amount: '150000',
        pp_MerchantID: 'MC_TEST',
        pp_TxnRefNo: 'T12345',
      };
      const sig = computeJazzCashSecureHash(sample, 'SALT_ABC');
      expect(sig).toMatch(/^[0-9A-F]{64}$/);
      expect(verifyJazzCashSecureHash({ ...sample, pp_SecureHash: sig }, 'SALT_ABC')).toBe(true);
      expect(
        verifyJazzCashSecureHash({ ...sample, pp_SecureHash: 'F'.repeat(64) }, 'SALT_ABC')
      ).toBe(false);
    });
  });
});
