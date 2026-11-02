import type { TSESLint } from '@typescript-eslint/utils';

import noUnnecessaryIsValidCheck from './rules/no-unnecessary-is-valid-check';
import requireChunkLoadedCheck from './rules/require-chunk-loaded-check';
import requireExecutionPrivilege from './rules/require-execution-privilege';
import requireIsValidCallCheck from './rules/require-is-valid-call-check';
import requireIsValidCheck from './rules/require-is-valid-check';

const PLUGIN_NAMESPACE = 'minecraft-isvalid';

const rules = {
  'require-is-valid-check': requireIsValidCheck,
  'no-unnecessary-is-valid-check': noUnnecessaryIsValidCheck,
  'require-execution-privilege': requireExecutionPrivilege,
  'require-chunk-loaded-check': requireChunkLoadedCheck,
  'require-is-valid-call-check': requireIsValidCallCheck,
};

const plugin: TSESLint.FlatConfig.Plugin & {
  rules: typeof rules;
  configs: Record<string, TSESLint.FlatConfig.Config>;
} = {
  meta: {
    name: 'eslint-plugin-minecraft-isvalid',
    version: '0.4.0',
  },
  rules,
  configs: {},
};

const recommendedRules: TSESLint.FlatConfig.Config['rules'] = {
  [`${PLUGIN_NAMESPACE}/require-is-valid-check`]: 'error',
  [`${PLUGIN_NAMESPACE}/no-unnecessary-is-valid-check`]: 'warn',
  [`${PLUGIN_NAMESPACE}/require-execution-privilege`]: 'error',
  [`${PLUGIN_NAMESPACE}/require-chunk-loaded-check`]: 'warn',
  [`${PLUGIN_NAMESPACE}/require-is-valid-call-check`]: 'error',
};

const recommended: TSESLint.FlatConfig.Config = {
  name: 'minecraft-isvalid/recommended',
  plugins: { [PLUGIN_NAMESPACE]: plugin },
  rules: recommendedRules,
};

plugin.configs.recommended = recommended;
plugin.configs['flat/recommended'] = recommended;

export = plugin;
