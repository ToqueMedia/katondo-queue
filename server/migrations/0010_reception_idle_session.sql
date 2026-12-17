ALTER TABLE `users` ADD `last_activity_at` timestamp;--> statement-breakpoint
ALTER TABLE `users` ADD `session_version` int DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Sessões de recepção já abertas no deploy ganham uma janela de inactividade completa.
-- UTC_TIMESTAMP: o Drizzle grava e lê timestamps em UTC (NOW() depende do fuso da sessão).
UPDATE `users` SET `last_activity_at` = UTC_TIMESTAMP() WHERE `station_id` IS NOT NULL;
