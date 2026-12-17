import { accountKey } from './key.mjs'
const key = await accountKey()
const response = await fetch('https://api.deepseek.com/user/balance', {
  redirect: 'error',
  signal: AbortSignal.timeout(10000),
  headers: { Authorization: 'Bearer ' + key },
})
if (!response.ok) throw Error('DeepSeek 账号检查失败，HTTP ' + response.status)
const { is_available } = await response.json()
if (is_available !== true) {
  console.error(
    'DeepSeek 余额不可用，主模型对话尚未通过验收。仍可打开只读面板。',
  )
  process.exitCode = 1
} else
  console.log('DeepSeek 账户余额可用。模型调用会消耗额度，工具链仍需独立验证。')
