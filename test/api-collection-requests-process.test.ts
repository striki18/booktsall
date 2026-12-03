/**
 * Mocked tests for app/api/collection-requests/[id]/process/route.ts
 * 
 * Tests cover:
 * - Invalid UUID
 * - Unauthenticated request
 * - Missing collection request
 * - Cross-realm access rejected before processing
 * - Authorized processing success
 * - Processing and database failures
 */

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  from: vi.fn(),
  processCollectionRequestDocuments: vi.fn(),
  updateRegisterForDocument: vi.fn(),
}));

// Mock dependencies at module boundaries
vi.mock('@/lib/auth', () => ({
  requireAuth: mocks.requireAuth,
  getCurrentUser: vi.fn(),
  getUserRealmId: vi.fn(),
  getServerAuth: vi.fn(),
}));

vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { from: mocks.from },
}));

vi.mock('@/lib/document-extraction', () => ({
  processCollectionRequestDocuments: mocks.processCollectionRequestDocuments,
}));

vi.mock('@/lib/qbo-evidence-register', () => ({
  updateRegisterForDocument: mocks.updateRegisterForDocument,
}));

vi.mock('@/lib/qbo-evidence-ingestion', () => ({
  recordProcessedEvidence: vi.fn(),
}));

// Import the route handler dynamically
let routeModule: typeof import('@/app/api/collection-requests/[id]/process/route');

beforeEach(async () => {
  vi.clearAllMocks();
  
  // Import the route module fresh
  vi.resetModules();
  routeModule = await import('@/app/api/collection-requests/[id]/process/route');
});

afterEach(() => {
  vi.resetAllMocks();
});

const createMockRequest = ({ id }: { id: string }) =>
  new NextRequest('http://localhost/api/collection-requests/' + encodeURIComponent(id) + '/process', {
    method: 'POST',
  });

describe('app/api/collection-requests/[id]/process/route.ts - POST', () => {
  const validCollectionRequestId = '123e4567-e89b-12d3-a456-426614174000';
  const mockUser = { id: 'user_123' };
  const mockRealmId = 'realm_123';

  describe('Invalid UUID', () => {
    it('should return 400 for invalid UUID format', async () => {
      const mockRequest = createMockRequest({ id: 'invalid-uuid' });
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve({ id: 'invalid-uuid' }) });
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.error).toBe('Invalid id');
    });

    it('should return 400 for empty id', async () => {
      const mockRequest = createMockRequest({ id: '' });
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve({ id: '' }) });
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.error).toBe('Invalid id');
    });

    it('should return 400 for missing id', async () => {
      const mockRequest = createMockRequest({ id: '' });
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve({} as { id: string }) });
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.error).toBe('Invalid id');
    });

    it('should return 400 for malformed UUID (too short)', async () => {
      const mockRequest = createMockRequest({ id: '123e4567' });
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve({ id: '123e4567' }) });
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.error).toBe('Invalid id');
    });

    it('should return 400 for malformed UUID (wrong format)', async () => {
      const mockRequest = createMockRequest({ id: '123e4567-e89b-12d3-a456' });
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve({ id: '123e4567-e89b-12d3-a456' }) });
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.error).toBe('Invalid id');
    });
  });

  describe('Unauthenticated Request', () => {

    it('should return 401 when unauthenticated', async () => {
      mocks.requireAuth.mockRejectedValue(new Error('UNAUTHORIZED'));

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json.error).toBe('Unauthorized');
    });

    it('should return 400 when no realm ID', async () => {
      mocks.requireAuth.mockRejectedValue(new Error('NO_REALM_ID'));

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.error).toBe('No realm ID associated with user');
    });

    it('should return 403 when forbidden', async () => {
      mocks.requireAuth.mockRejectedValue(new Error('FORBIDDEN'));

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(403);
      expect(json.error).toBe('Forbidden: Cannot access other realm data');
    });
  });

  describe('Missing Collection Request', () => {
    beforeEach(() => {
      mocks.requireAuth.mockResolvedValue({ user: mockUser, realmId: mockRealmId });
    });

    it('should return 404 when collection request not found', async () => {
      const mockSingle = vi.fn().mockResolvedValue({ data: null, error: null });
      const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockSingle });
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });
      const mockFrom = vi.fn().mockReturnValue({ select: mockSelect });
      mocks.from.mockImplementation(mockFrom);

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(404);
      expect(json.error).toBe('Collection request not found');
    });

    it('should return 500 and stop processing when database lookup fails', async () => {
      const mockSingle = vi.fn().mockResolvedValue({ data: null, error: { message: 'DB error', code: 'ERROR' } });
      const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockSingle });
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });
      const mockFrom = vi.fn().mockReturnValue({ select: mockSelect });
      mocks.from.mockImplementation(mockFrom);

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json.error).toBe('Could not process collection documents');
      expect(mocks.processCollectionRequestDocuments).not.toHaveBeenCalled();
      expect(mocks.updateRegisterForDocument).not.toHaveBeenCalled();
    });
  });

  describe('Cross-Realm Access Rejected Before Processing', () => {
    beforeEach(() => {
      mocks.requireAuth.mockResolvedValue({ user: mockUser, realmId: mockRealmId });
    });

    it('should return 403 when collection request belongs to different realm', async () => {
      const mockSingle = vi.fn().mockResolvedValue({ 
        data: { realm_id: 'different_realm' }, 
        error: null 
      });
      const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockSingle });
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });
      const mockFrom = vi.fn().mockReturnValue({ select: mockSelect });
      mocks.from.mockImplementation(mockFrom);

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(403);
      expect(json.error).toBe('Forbidden: Cannot process collection request for another realm');
      // Should NOT call processCollectionRequestDocuments
      expect(mocks.processCollectionRequestDocuments).not.toHaveBeenCalled();
    });
  });

  describe('Authorized Processing Success', () => {
    beforeEach(() => {
      mocks.requireAuth.mockResolvedValue({ user: mockUser, realmId: mockRealmId });
    });

    it('should return 200 with results on successful processing', async () => {
      const mockCollectionRequest = { realm_id: mockRealmId };
      const mockSingle = vi.fn().mockResolvedValue({ data: mockCollectionRequest, error: null });
      const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockSingle });
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });
      const mockFrom = vi.fn().mockReturnValue({ select: mockSelect });
      mocks.from.mockImplementation(mockFrom);

      const mockProcessResults = [
        {
          matchResult: {
            documentId: 'doc_1',
            qboTxnId: 'txn_1',
            confidence: 95,
            matchType: 'EXACT',
          },
          extractedFields: { amount: 100, date: '2023-01-15' },
          isDuplicate: false,
          duplicateOfDocumentId: null,
        },
        {
          matchResult: {
            documentId: 'doc_2',
            qboTxnId: 'txn_2',
            confidence: 85,
            matchType: 'FUZZY',
          },
          extractedFields: { amount: 200, date: '2023-01-16' },
          isDuplicate: false,
          duplicateOfDocumentId: null,
        },
      ];

      mocks.processCollectionRequestDocuments.mockResolvedValue(mockProcessResults);
      mocks.updateRegisterForDocument.mockResolvedValue(undefined);

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toHaveLength(2);
      expect(json[0].matchResult.documentId).toBe('doc_1');
      expect(json[1].matchResult.documentId).toBe('doc_2');
      
      // Verify processCollectionRequestDocuments was called with correct ID
      expect(mocks.processCollectionRequestDocuments).toHaveBeenCalledWith(validCollectionRequestId);
      
      // Verify updateRegisterForDocument was called for each result
      expect(mocks.updateRegisterForDocument).toHaveBeenCalledTimes(2);
      expect(mocks.updateRegisterForDocument).toHaveBeenCalledWith(
        'doc_1',
        mockRealmId,
        validCollectionRequestId,
        mockProcessResults[0].matchResult,
        mockProcessResults[0].extractedFields,
        mockProcessResults[0].isDuplicate,
        mockProcessResults[0].duplicateOfDocumentId
      );
      expect(mocks.updateRegisterForDocument).toHaveBeenCalledWith(
        'doc_2',
        mockRealmId,
        validCollectionRequestId,
        mockProcessResults[1].matchResult,
        mockProcessResults[1].extractedFields,
        mockProcessResults[1].isDuplicate,
        mockProcessResults[1].duplicateOfDocumentId
      );
    });

    it('should handle empty results array', async () => {
      const mockCollectionRequest = { realm_id: mockRealmId };
      const mockSingle = vi.fn().mockResolvedValue({ data: mockCollectionRequest, error: null });
      const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockSingle });
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });
      const mockFrom = vi.fn().mockReturnValue({ select: mockSelect });
      mocks.from.mockImplementation(mockFrom);

      mocks.processCollectionRequestDocuments.mockResolvedValue([]);
      mocks.updateRegisterForDocument.mockResolvedValue(undefined);

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual([]);
      expect(mocks.updateRegisterForDocument).not.toHaveBeenCalled();
    });
  });

  describe('Processing and Database Failures', () => {
    beforeEach(() => {
      mocks.requireAuth.mockResolvedValue({ user: mockUser, realmId: mockRealmId });
      
      const mockCollectionRequest = { realm_id: mockRealmId };
      const mockSingle = vi.fn().mockResolvedValue({ data: mockCollectionRequest, error: null });
      const mockEq = vi.fn().mockReturnValue({ maybeSingle: mockSingle });
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq });
      const mockFrom = vi.fn().mockReturnValue({ select: mockSelect });
      mocks.from.mockImplementation(mockFrom);
    });

    it('withholds private exception details from responses and logs', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        mocks.processCollectionRequestDocuments.mockRejectedValue(new Error('PRIVATE_SECRET not found'));
        const response = await routeModule.POST(createMockRequest({ id: validCollectionRequestId }), {
          params: Promise.resolve({ id: validCollectionRequestId }),
        });
        expect(response.status).toBe(500);
        expect(await response.json()).toEqual({ error: 'Could not process collection documents' });
        expect(log).toHaveBeenCalledWith('Collection request processing failed');
        expect(JSON.stringify(log.mock.calls)).not.toContain('PRIVATE_SECRET');
      } finally {
        log.mockRestore();
      }
    });
    it('should return 500 when processCollectionRequestDocuments throws', async () => {
      mocks.processCollectionRequestDocuments.mockRejectedValue(new Error('Processing failed'));
      mocks.updateRegisterForDocument.mockResolvedValue(undefined);

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json.error).toBe('Could not process collection documents');
    });

    it('should return 404 when processCollectionRequestDocuments throws "not found" error', async () => {
      mocks.processCollectionRequestDocuments.mockRejectedValue(new Error('Collection request not found'));
      mocks.updateRegisterForDocument.mockResolvedValue(undefined);

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(404);
      expect(json.error).toBe('Collection request not found');
    });

    it('should return 500 when updateRegisterForDocument throws', async () => {
      const mockProcessResults = [
        {
          matchResult: {
            documentId: 'doc_1',
            qboTxnId: 'txn_1',
            confidence: 95,
            matchType: 'EXACT',
          },
          extractedFields: { amount: 100, date: '2023-01-15' },
          isDuplicate: false,
          duplicateOfDocumentId: null,
        },
      ];

      mocks.processCollectionRequestDocuments.mockResolvedValue(mockProcessResults);
      mocks.updateRegisterForDocument.mockRejectedValue(new Error('Database update failed'));

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json.error).toBe('Could not process collection documents');
    });

    it('should return 404 when updateRegisterForDocument throws "not found" error', async () => {
      const mockProcessResults = [
        {
          matchResult: {
            documentId: 'doc_1',
            qboTxnId: 'txn_1',
            confidence: 95,
            matchType: 'EXACT',
          },
          extractedFields: { amount: 100, date: '2023-01-15' },
          isDuplicate: false,
          duplicateOfDocumentId: null,
        },
      ];

      mocks.processCollectionRequestDocuments.mockResolvedValue(mockProcessResults);
      mocks.updateRegisterForDocument.mockRejectedValue(new Error('Document not found'));

      const params = { id: validCollectionRequestId };
      const mockRequest = createMockRequest(params);
      const response = await routeModule.POST(mockRequest, { params: Promise.resolve(params) });
      const json = await response.json();

      expect(response.status).toBe(404);
      expect(json.error).toBe('Document not found');
    });
  });
});
