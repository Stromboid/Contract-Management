import type { ReactNode } from 'react';

export function RequirePermission({
  children,
}: {
  codes: string[];
  children: ReactNode;
}) {
  // V32 单用户工作台模式：直通渲染页面
  return <>{children}</>;
}
