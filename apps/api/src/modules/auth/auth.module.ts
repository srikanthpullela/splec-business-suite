import { Module } from '@nestjs/common';
import { CompaniesController } from '../companies/companies.controller';
import { CompaniesService } from '../companies/companies.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

@Module({
  controllers: [AuthController, CompaniesController],
  providers: [AuthService, CompaniesService],
  exports: [AuthService, CompaniesService],
})
export class AuthModule {}
