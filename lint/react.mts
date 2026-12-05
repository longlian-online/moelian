import type { OxlintConfig, OxlintOverride } from 'oxlint';

export const REACT_SETTINGS: NonNullable<OxlintConfig['settings']> = {
  react: {
    version: '19',
    linkComponents: [{ name: 'Link', attribute: 'to' }],
  },
};

export const REACT_OVERRIDES: Array<OxlintOverride> = [
  {
    files: ['apps/admin/**/*.{ts,tsx}'],
    plugins: ['react', 'jsx-a11y'],
    rules: {
      // React 19 自动 JSX 运行时无需显式导入 React，覆盖 Suspicious 分类默认报错
      'react/react-in-jsx-scope': 'off',
      // 显式开启 Pedantic 分类下的经典 Hooks 规则
      'react/rules-of-hooks': 'error',
      'react/jsx-no-target-blank': 'error',
      'react/self-closing-comp': 'error',
      'react/button-has-type': 'error',
    },
  },
];
