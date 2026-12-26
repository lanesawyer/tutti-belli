CREATE TABLE `Equipment` (
	`id` text PRIMARY KEY NOT NULL,
	`ensembleId` text NOT NULL,
	`name` text NOT NULL,
	`quantity` integer DEFAULT 1 NOT NULL,
	`location` text,
	`condition` text DEFAULT 'good' NOT NULL,
	`notes` text,
	`createdAt` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`ensembleId`) REFERENCES `Ensemble`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `Equipment_ensembleId_idx` ON `Equipment` (`ensembleId`);