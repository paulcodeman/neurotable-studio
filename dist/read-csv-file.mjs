export async function readCsvFile(file) {
  const bytes = await file.arrayBuffer();
  // Blob.text() silently substitutes replacement characters in invalid UTF-8.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new Error('Не удалось прочитать кодировку. Сохрани файл как CSV UTF-8 и загрузи снова.');
  }
}
