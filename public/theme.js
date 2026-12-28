const systemTheme = matchMedia('(prefers-color-scheme: dark)');
let appearance = localStorage.getItem('barangay-appearance') || 'system';

function applyAppearance() {
  const dark = appearance === 'dark' || (appearance === 'system' && systemTheme.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

applyAppearance();
systemTheme.addEventListener('change', applyAppearance);
