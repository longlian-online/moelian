import 'reflect-metadata';

// 隔离本地 .env 文件，确保所有单测与内存 E2E 测试只消费显式注入的配置。
process.env.MOELIAN_SKIP_DOTENV = 'true';
