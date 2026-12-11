import { useState } from 'react';

// 弹窗重开时递增会话 key，确保退场期间重开也能重置子表单局部状态。
export const useDialogOpenSession = (isOpen: boolean): number => {
  const [prevOpen, setPrevOpen] = useState(false);
  const [openSession, setOpenSession] = useState(0);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setOpenSession((count) => count + 1);
    }
  }
  return openSession;
};
