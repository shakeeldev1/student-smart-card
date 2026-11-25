import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { envValidationSchema } from './config/env.validation';
import { UsersModule } from './modules/users/users.module';
import { InstitutionsModule } from './modules/institutions/institutions.module';
import { EmailModule } from './modules/email/email.module';
import { AuthModule } from './modules/auth/auth.module';
import { StudentsModule } from './modules/students/students.module';
import { CardsModule } from './modules/cards/cards.module';
import { InternshipsModule } from './modules/internships/internships.module';
import { ClaimsModule } from './modules/claims/claims.module';
import { AdminModule } from './modules/admin/admin.module';
import { ClassesModule } from './modules/classes/classes.module';
import { IndividualsModule } from './modules/individuals/individuals.module';
import { EfuModule } from './modules/efu/efu.module';
import { AreaModule } from './modules/area/area.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { CorporateModule } from './modules/corporate/corporate.module';
import { EcommerceIntegrationModule } from './modules/ecommerce-integration/ecommerce-integration.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { CommissionModule } from './modules/commission/commission.module';
import { IntegrationEventsModule } from './modules/integration-events/integration-events.module';
import { CommissionSyncModule } from './modules/commission-sync/commission-sync.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: envValidationSchema,
      validationOptions: { abortEarly: false },
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('DB_HOST'),
        port: config.get<number>('DB_PORT'),
        username: config.get<string>('DB_USERNAME'),
        password: config.get<string>('DB_PASSWORD'),
        database: config.get<string>('DB_NAME'),
        synchronize: false,
        logging: config.get<boolean>('DB_LOGGING'),
        ssl: config.get<boolean>('DB_SSL')
          ? { rejectUnauthorized: false }
          : false,
        entities: [__dirname + '/**/*.entity{.ts,.js}'],
      }),
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            ttl: config.get<number>('THROTTLE_TTL')! * 1000,
            limit: config.get<number>('THROTTLE_LIMIT')!,
          },
        ],
      }),
    }),
    EmailModule,
    UsersModule,
    InstitutionsModule,
    AuthModule,
    StudentsModule,
    CardsModule,
    InternshipsModule,
    ClaimsModule,
    AdminModule,
    ClassesModule,
    IndividualsModule,
    EfuModule,
    AreaModule,
    PaymentsModule,
    CorporateModule,
    EcommerceIntegrationModule,
    ReviewsModule,
    CommissionModule,
    IntegrationEventsModule,
    CommissionSyncModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
