import { CacheModule } from '@nestjs/cache-manager';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AppController } from './app.controller';
import { AddressController } from './controllers/address/address.controller';
import { ClientController } from './controllers/client/client.controller';
import { BitcoinAddressValidator } from './models/validators/bitcoin-address.validator';
import { AddressSettingsModule } from './ORM/address-settings/address-settings.module';
import { BlocksModule } from './ORM/blocks/blocks.module';
import { ClientStatisticsModule } from './ORM/client-statistics/client-statistics.module';
import { ClientModule } from './ORM/client/client.module';
import { RpcBlocksModule } from './ORM/rpc-block/rpc-block.module';
import { TelegramSubscriptionsModule } from './ORM/telegram-subscriptions/telegram-subscriptions.module';
import { DiscordSubscriptionsModule } from './ORM/discord-subscriptions/discord-subscriptions.module';
import { AppService } from './services/app.service';
import { BitcoinRpcService } from './services/bitcoin-rpc.service';
import { DiscordService } from './services/discord.service';
import { NotificationService } from './services/notification.service';
import { NtfyService } from './services/ntfy.service';
import { StratumV1JobsService } from './services/stratum-v1-jobs.service';
import { StratumV1Service } from './services/stratum-v1.service';
import { StratumV2Service } from './services/stratum-v2.service';
import { TelegramService } from './services/telegram.service';
import { ExternalSharesService } from './services/external-shares.service';
import { ExternalShareController } from './controllers/external-share/external-share.controller';
import { ExternalSharesModule } from './ORM/external-shares/external-shares.module';
import { PoolHistoryModule } from './ORM/pool-history/pool-history.module';

const ORMModules = [
    ClientStatisticsModule,
    ClientModule,
    AddressSettingsModule,
    TelegramSubscriptionsModule,
    DiscordSubscriptionsModule,
    BlocksModule,
    RpcBlocksModule,
    ExternalSharesModule,
    PoolHistoryModule
]

@Module({
    imports: [
        ConfigModule.forRoot(),
        TypeOrmModule.forRoot({
            type: 'better-sqlite3',
            database: './DB/hashsolo.sqlite',
            synchronize: true,
            autoLoadEntities: true,
            logging: false,
            enableWAL: true,
            timeout: 30 * 1000,
        }),
        CacheModule.register(),
        ScheduleModule.forRoot(),
        ...ORMModules
    ],
    controllers: [
        AppController,
        ClientController,
        AddressController,
        ExternalShareController
    ],
    providers: [
        DiscordService,
        AppService,
        StratumV1Service,
        StratumV2Service,
        TelegramService,
        BitcoinRpcService,
        NotificationService,
        NtfyService,
        BitcoinAddressValidator,
        StratumV1JobsService,
        ExternalSharesService,
    ],
})
export class AppModule {}
