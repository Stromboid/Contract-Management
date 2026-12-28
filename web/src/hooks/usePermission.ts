export function usePermission(_codes?: string | string[] | null): boolean {
  // V32 单用户工作台模式：不设多级审批与角色分级权限，默认全部放行
  return true;
}

