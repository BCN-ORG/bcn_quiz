import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { NotificationModule } from '../notification/notification.module';
import { DiscordWebhookModule } from '../discord-webhook/discord-webhook.module';
import { MinioService } from '../common/storage/minio.service';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

@Module({
  imports: [
    PrismaModule,
    ProfilesModule,
    NotificationModule,
    DiscordWebhookModule,
  ],
  controllers: [SupportController],
  providers: [SupportService, MinioService],
  exports: [SupportService],
})
export class SupportModule {}
