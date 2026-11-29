const companyRoles: Record<string, string> = { owner: '公司所有者', admin: '公司管理员', member: '普通成员' }
const userStatuses: Record<string, string> = { active: '正常', disabled: '已禁用' }
export const companyRoleLabel = (role: string) => companyRoles[role] || '未知权限'
export const platformRoleLabel = (role: string) => role === 'admin' ? '平台管理员' : '普通用户'
export const userStatusLabel = (status: string) => userStatuses[status] || '未知状态'
