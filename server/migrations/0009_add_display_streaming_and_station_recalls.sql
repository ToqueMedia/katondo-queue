ALTER TABLE `display_configs` ADD `content_mode` varchar(10) DEFAULT 'ads' NOT NULL;--> statement-breakpoint
ALTER TABLE `display_configs` ADD `tv_stream_url` varchar(500);--> statement-breakpoint
ALTER TABLE `stations` ADD `max_recalls` int DEFAULT 2 NOT NULL;