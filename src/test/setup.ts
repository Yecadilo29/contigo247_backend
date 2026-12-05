// Global test environment: only environment variables. Tests that need the database mock
// '../config/database.js' themselves, so no test can ever reach a real database by accident.
process.env['NODE_ENV'] = 'test';
process.env['DB_HOST'] = 'localhost';
process.env['DB_PORT'] = '5432';
process.env['DB_NAME'] = 'contigo247_test';
process.env['DB_USER'] = 'test';
process.env['DB_PASSWORD'] = 'test-password-not-a-secret';
process.env['JWT_ACCESS_SECRET'] = 'test-access-secret-0123456789-abcdefghijkl';
process.env['JWT_REFRESH_SECRET'] = 'test-refresh-secret-9876543210-lkjihgfedcba';
process.env['JWT_ACCESS_EXPIRES_IN'] = '15m';
process.env['JWT_REFRESH_EXPIRES_IN'] = '7d';
process.env['CORS_ORIGIN'] = 'http://localhost:3000';
process.env['S3_ENDPOINT'] = 'http://localhost:9050';
process.env['S3_ACCESS_KEY'] = 'test-key';
process.env['S3_SECRET_KEY'] = 'test-secret-key';
process.env['S3_BUCKET'] = 'test-bucket';
process.env['SMTP_HOST'] = 'localhost';
process.env['SMTP_PORT'] = '1025';
process.env['SMTP_FROM_EMAIL'] = 'test@contigo247.com';
process.env['SCHEDULER_ENABLED'] = 'false';
process.env['LOG_LEVEL'] = 'silent';
