export type PasswordIssue = 'short' | 'long' | 'categories' | 'mismatch'
export const PASSWORD_HINT = '至少8位，包含大写字母、小写字母、数字、符号中的至少三类'
export function passwordIssue(password: string): PasswordIssue | null {
  if (new TextEncoder().encode(password).length > 256) return 'long'
  if (password.length < 8) return 'short'
  if ([/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9\s]/].filter(rule => rule.test(password)).length < 3) return 'categories'
  return null
}
export function passwordMessage(issue: PasswordIssue, language = 'zh') {
  const messages = language.startsWith('en') ? {
    short: 'Use at least 8 characters.', long: 'Password is too long. Please shorten it and try again.',
    categories: 'Include at least three of: uppercase, lowercase, numbers and symbols.', mismatch: 'Passwords do not match.',
  } : {
    short: '密码至少8位', long: '密码过长，请缩短后重试',
    categories: '请包含大写字母、小写字母、数字、符号中的至少三类', mismatch: '两次密码不一致',
  }
  return messages[issue]
}
export class PasswordPolicyError extends Error {
  constructor(readonly issue: PasswordIssue) { super(passwordMessage(issue)) }
}
export function strongPassword(password: string) { return passwordIssue(password) === null }
