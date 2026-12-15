import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import {
  MAX_RESOURCE_FILE_BYTES,
  MAX_RESOURCE_FILENAME_LENGTH,
} from '../../src/constants/limits.js';
import { MESSAGES } from '../../src/constants/messages.js';
import {
  buildResourceStoragePath,
  computeSha256Hex,
  isAllowedResourceMimeType,
  matchesMagicBytes,
  sanitizeOriginalFilename,
  validateUploadedResourceFile,
} from '../../src/modules/resources/file-validation.js';
import { AppError } from '../../src/utils/app-error.js';

function makeMulterFile(overrides: Partial<Express.Multer.File>): Express.Multer.File {
  const buffer = overrides.buffer ?? Buffer.from('%PDF-1.4\n%test');
  return {
    fieldname: 'file',
    originalname: 'lecture-notes.pdf',
    encoding: '7bit',
    mimetype: 'application/pdf',
    size: buffer.length,
    buffer,
    stream: undefined as unknown as Express.Multer.File['stream'],
    destination: '',
    filename: '',
    path: '',
    ...overrides,
  };
}

describe('file-validation', () => {
  describe('isAllowedResourceMimeType & matchesMagicBytes', () => {
    it('accepts all 7 supported academic resource formats with valid signatures', () => {
      const validSamples = [
        {
          mime: 'application/pdf' as const,
          fileType: 'pdf' as const,
          ext: 'pdf',
          buffer: Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'),
        },
        {
          mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const,
          fileType: 'docx' as const,
          ext: 'docx',
          buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]),
        },
        {
          mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' as const,
          fileType: 'pptx' as const,
          ext: 'pptx',
          buffer: Buffer.from([0x50, 0x4b, 0x05, 0x06, 0x00, 0x00, 0x00, 0x00]),
        },
        {
          mime: 'text/plain' as const,
          fileType: 'txt' as const,
          ext: 'txt',
          buffer: Buffer.from('AVL tree notes — الگورتھمز\n', 'utf-8'),
        },
        {
          mime: 'image/png' as const,
          fileType: 'png' as const,
          ext: 'png',
          buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
        },
        {
          mime: 'image/jpeg' as const,
          fileType: 'jpeg' as const,
          ext: 'jpg',
          buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
        },
        {
          mime: 'video/mp4' as const,
          fileType: 'mp4' as const,
          ext: 'mp4',
          buffer: Buffer.from([
            0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
          ]),
        },
      ];

      for (const sample of validSamples) {
        expect(isAllowedResourceMimeType(sample.mime)).toBe(true);
        expect(matchesMagicBytes(sample.buffer, sample.mime)).toBe(true);

        const validated = validateUploadedResourceFile(
          makeMulterFile({
            mimetype: sample.mime === 'text/plain' ? 'text/plain; charset=utf-8' : sample.mime,
            originalname: `sample.${sample.ext}`,
            buffer: sample.buffer,
          }),
        );

        expect(validated.mimeType).toBe(sample.mime);
        expect(validated.fileType).toBe(sample.fileType);
        expect(validated.extension).toBe(sample.ext);
        expect(validated.sizeBytes).toBe(sample.buffer.length);
        expect(validated.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    });

    it('rejects unsupported MIME types and spoofed magic bytes', () => {
      expect(isAllowedResourceMimeType('text/html')).toBe(false);
      expect(isAllowedResourceMimeType('application/javascript')).toBe(false);

      expect(matchesMagicBytes(Buffer.from('<html>not a pdf</html>'), 'application/pdf')).toBe(
        false,
      );
      expect(
        matchesMagicBytes(
          Buffer.from('plain text'),
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ),
      ).toBe(false);
      expect(matchesMagicBytes(Buffer.from([0x00, 0x01, 0x02]), 'image/png')).toBe(false);
      expect(matchesMagicBytes(Buffer.from([0x00, 0x01, 0x02]), 'image/jpeg')).toBe(false);
      expect(matchesMagicBytes(Buffer.from('not-an-mp4-box'), 'video/mp4')).toBe(false);
      expect(matchesMagicBytes(Buffer.from([0x68, 0x69, 0x00, 0x21]), 'text/plain')).toBe(false);
      expect(matchesMagicBytes(Buffer.from([0xff, 0xfe, 0xfd]), 'text/plain')).toBe(false);
      expect(matchesMagicBytes(Buffer.alloc(0), 'text/plain')).toBe(false);
    });
  });

  describe('validateUploadedResourceFile error cases', () => {
    it('throws 400 when file is missing or empty', () => {
      expect(() => validateUploadedResourceFile(undefined)).toThrow(AppError);
      try {
        validateUploadedResourceFile(undefined);
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 400,
          code: ERROR_CODES.BAD_REQUEST,
          message: MESSAGES.RESOURCE_FILE_REQUIRED,
        });
      }

      try {
        validateUploadedResourceFile(makeMulterFile({ buffer: Buffer.alloc(0), size: 0 }));
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 400,
          code: ERROR_CODES.BAD_REQUEST,
          message: MESSAGES.RESOURCE_FILE_EMPTY,
        });
      }
    });

    it('throws 413 PAYLOAD_TOO_LARGE when file exceeds 25 MB', () => {
      try {
        validateUploadedResourceFile(makeMulterFile({ size: MAX_RESOURCE_FILE_BYTES + 1 }));
        expect.unreachable('Should have thrown payloadTooLarge');
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 413,
          code: ERROR_CODES.PAYLOAD_TOO_LARGE,
          message: MESSAGES.RESOURCE_FILE_TOO_LARGE,
        });
      }
    });

    it('throws 400 for unsupported MIME type and signature mismatch', () => {
      try {
        validateUploadedResourceFile(
          makeMulterFile({ mimetype: 'text/html', buffer: Buffer.from('<script>x</script>') }),
        );
        expect.unreachable('Should have thrown unsupported MIME');
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 400,
          code: ERROR_CODES.BAD_REQUEST,
          message: MESSAGES.RESOURCE_FILE_UNSUPPORTED_TYPE,
        });
      }

      try {
        validateUploadedResourceFile(
          makeMulterFile({
            mimetype: 'application/pdf',
            buffer: Buffer.from('<script>alert(1)</script>'),
          }),
        );
        expect.unreachable('Should have thrown signature mismatch');
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 400,
          code: ERROR_CODES.BAD_REQUEST,
          message: MESSAGES.RESOURCE_FILE_SIGNATURE_MISMATCH,
        });
      }
    });
  });

  describe('sanitizeOriginalFilename, computeSha256Hex & buildResourceStoragePath', () => {
    it('strips directory paths, removes control chars, falls back when empty, and caps at 255 chars', () => {
      expect(sanitizeOriginalFilename('../../etc/passwd', 'txt')).toBe('passwd');
      expect(sanitizeOriginalFilename('C:\\Users\\Alice\\week  1\x00\x1f.pdf', 'pdf')).toBe(
        'week 1.pdf',
      );
      expect(sanitizeOriginalFilename('   \x00\x7f   ', 'pdf')).toBe('resource.pdf');
      expect(sanitizeOriginalFilename(undefined, 'png')).toBe('resource.png');

      const longName = `${'a'.repeat(300)}.pdf`;
      const sanitized = sanitizeOriginalFilename(longName, 'pdf');
      expect(sanitized.length).toBe(MAX_RESOURCE_FILENAME_LENGTH);
      expect(sanitized.endsWith('.pdf')).toBe(true);
    });

    it('computes deterministic lowercase 64-hex SHA-256 and unique storage paths', () => {
      const buf = Buffer.from('deterministic-content');
      const h1 = computeSha256Hex(buf);
      const h2 = computeSha256Hex(buf);
      expect(h1).toBe(h2);
      expect(h1).toMatch(/^[0-9a-f]{64}$/);

      const path1 = buildResourceStoragePath('comm-1', 'res-1', 'pdf');
      const path2 = buildResourceStoragePath('comm-1', 'res-1', 'pdf');
      expect(path1).toMatch(/^communities\/comm-1\/resources\/res-1\/[0-9a-f-]{36}\.pdf$/);
      expect(path1).not.toBe(path2);
    });
  });
});
