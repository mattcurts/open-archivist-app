import { apiClient } from './client';

describe('apiClient', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test('get() resolves with parsed JSON on success', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({ hello: 'world' }),
    }) as unknown as typeof fetch;

    await expect(apiClient.get('/collections')).resolves.toEqual({ hello: 'world' });
    const [calledUrl, calledInit] = (globalThis.fetch as jest.Mock).mock.calls[0];
    expect(calledUrl).toEqual(expect.stringContaining('/collections'));
    expect((calledInit.headers as Headers).get('Content-Type')).toBe('application/json');
  });

  test('post() sends a JSON body and throws on a non-ok response', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      json: async () => ({}),
    }) as unknown as typeof fetch;

    await expect(apiClient.post('/collections', { name: 'Book' })).rejects.toThrow('500');
    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/collections'),
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ name: 'Book' }) })
    );
  });

  test('does not parse a body on a 204 No Content response', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 204,
      statusText: 'No Content',
      json: jest.fn().mockRejectedValue(new Error('should not be called')),
    }) as unknown as typeof fetch;

    await expect(apiClient.post('/collections/1/done')).resolves.toBeUndefined();
  });

  test('patch() sends a JSON body with the PATCH method', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => [{ id: '1' }],
    }) as unknown as typeof fetch;

    await expect(
      apiClient.patch('/collections/1/pages/order', { pages: [{ page_id: '1', sequence_number: 1 }] })
    ).resolves.toEqual([{ id: '1' }]);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/collections/1/pages/order'),
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ pages: [{ page_id: '1', sequence_number: 1 }] }),
      })
    );
  });

  test('postForm() sends a FormData body without forcing a JSON content-type', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      statusText: 'Created',
      json: async () => ({ id: '1' }),
    }) as unknown as typeof fetch;

    const formData = new FormData();
    formData.append('scanned_by', 'alice');

    await expect(apiClient.postForm('/collections/1/pages', formData)).resolves.toEqual({
      id: '1',
    });
    const [calledUrl, calledInit] = (globalThis.fetch as jest.Mock).mock.calls[0];
    expect(calledUrl).toEqual(expect.stringContaining('/collections/1/pages'));
    expect(calledInit.method).toBe('POST');
    expect(calledInit.body).toBe(formData);
    expect((calledInit.headers as Headers).has('Content-Type')).toBe(false);
  });

  test('normalizes a path missing its leading slash', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({}),
    }) as unknown as typeof fetch;

    await apiClient.get('collections');
    const [calledUrl] = (globalThis.fetch as jest.Mock).mock.calls[0];
    expect(calledUrl).toBe('http://localhost:8000/collections');
  });
});
