import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { CoinModule } from '../coin/coin.module';
import { WalletModule } from '../wallet/wallet.module';
import { NotificationModule } from '../notification/notification.module';
import { DiscordWebhookModule } from '../discord-webhook/discord-webhook.module';
import { GuildController } from './guild.controller';
import { GuildService } from './guild.service';

@Module({
  imports: [
    PrismaModule,
    ProfilesModule,
    CoinModule,
    WalletModule,
    NotificationModule,
    DiscordWebhookModule,
  ],
  controllers: [GuildController],
  providers: [GuildService],
  exports: [GuildService],
})
export class GuildModule {}
