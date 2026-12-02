-- Novos caminhos de impressão do totem. Ficam numa migração própria porque o
-- PostgreSQL só deixa usar um valor novo de enum depois do commit.
ALTER TYPE "KioskPrinterDriver" ADD VALUE IF NOT EXISTS 'AUTO';
ALTER TYPE "KioskPrinterDriver" ADD VALUE IF NOT EXISTS 'WEBUSB_ZPL';
ALTER TYPE "KioskPrinterDriver" ADD VALUE IF NOT EXISTS 'PDF';
