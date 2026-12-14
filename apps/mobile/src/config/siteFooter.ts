/**
 * Cấu hình thông tin Footer & Nhóm phát triển 2026.
 * Có thể chỉnh sửa trực tiếp các trường bên dưới mà không cần sửa component Footer.
 */
export interface SiteFooterConfig {
  brandName: string;
  brandTagline: string;
  description: string;
  teamName: string;
  teamNote: string;
  copyrightYear: number;
}

export const SITE_FOOTER_CONFIG: SiteFooterConfig = {
  brandName: 'SỞI Fashion',
  brandTagline: 'Chất lượng - Tự nhiên',
  description:
    'Nền tảng thời trang thương mại điện tử tích hợp phòng thử đồ AI trên nền tảng Web & Mobile.',
  teamName: 'Nhóm phát triển NAMZIO / SỞI Fashion',
  teamNote: 'Đồ án Lập trình Đa nền tảng 2026',
  copyrightYear: 2026,
};
