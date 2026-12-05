/**
 * Check that a manifest export path is a relative package subpath without traversal.
 *
 * Accepted values start with `./`, contain no backslash or NUL byte, and have only non-empty
 * segments other than `.` and `..`. Absolute paths, Windows drives, and UNC prefixes therefore
 * never pass.
 */
export function isSafeExportPath(value: string): boolean {
  if (!value.startsWith('./') || value.includes('\\') || value.includes('\0')) {
    return false;
  }
  const segments = value.slice(2).split('/');
  if (segments.length === 0) {
    return false;
  }
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}
