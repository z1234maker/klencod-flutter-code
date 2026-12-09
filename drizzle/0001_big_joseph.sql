CREATE TABLE `listings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`title` varchar(160) NOT NULL,
	`description` text NOT NULL,
	`category` varchar(80) NOT NULL,
	`mode` enum('sale','swap') NOT NULL,
	`price` decimal(12,2),
	`neighborhood` varchar(120) NOT NULL,
	`ownerUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`status` enum('active','archived') NOT NULL DEFAULT 'active',
	CONSTRAINT `listings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `listings` ADD CONSTRAINT `listings_ownerUserId_users_id_fk` FOREIGN KEY (`ownerUserId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `listings_status_created_at_idx` ON `listings` (`status`,`createdAt`);--> statement-breakpoint
CREATE INDEX `listings_owner_created_at_idx` ON `listings` (`ownerUserId`,`createdAt`);