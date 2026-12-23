/**
 * 这台设备是不是「家长后台」用的（Berry 的手机 / 电脑）：存在本机 localStorage，不进备份、不同步。
 * 家长设备只从私有仓库拉妹妹的数据来看，不上传数据、不上传报告、不处理收件箱，免得覆盖 iPad 上的数据。
 */
export const ROLE_KEY = 'deviceRole';
export const isParentDevice = () => typeof localStorage !== 'undefined' && localStorage.getItem(ROLE_KEY) === 'parent';
export function setParentDevice(on: boolean) {
  if (on) localStorage.setItem(ROLE_KEY, 'parent');
  else localStorage.removeItem(ROLE_KEY);
}
