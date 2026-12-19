export function exampleSource(raw: string) {
  const source = raw.replace(/\r\n/g, '\n');
  const code = source.split('// --- shown on the site: start\n')[1].split('\n// --- shown on the site: end')[0];
  const whole = source.replace(/\/\/ --- shown on the site: .*\n/g, '').split('\n#[cfg(test)]')[0];
  return { code, whole };
}
