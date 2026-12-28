import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';

import { apiClient } from './client';
import { uploadPage } from './collections';

jest.mock('expo-file-system', () => ({
  File: class {
    type = 'image/jpeg';
    uri: string;
    constructor(...args: string[]) {
      this.uri = args[0];
    }
    get name() {
      return this.uri.split('/').pop();
    }
    async bytes() {
      return new TextEncoder().encode('jpeg-bytes');
    }
  },
}));

test('uploadPage sends a body that Expo fetch can serialize', async () => {
  // Expo replaces the global fetch, and its multipart encoder rejects React
  // Native's `{ uri, name, type }` file parts. Run the real encoder on the form.
  const append = jest.fn();
  globalThis.FormData = jest.fn(() => ({ append })) as unknown as typeof FormData;
  jest.spyOn(apiClient, 'postForm').mockResolvedValue({});

  await uploadPage('c1', 'file:///cache/page1.jpg', 'alice');

  const form = { entries: () => append.mock.calls } as unknown as FormData;
  const { body } = await convertFormDataAsync(form, 'boundary');
  const text = new TextDecoder().decode(body);
  expect(text).toContain('name="scanned_by"\r\n\r\nalice');
  expect(text).toContain('name="image"; filename="page1.jpg"');
  expect(text).toContain('content-type: image/jpeg\r\n\r\njpeg-bytes');
});
