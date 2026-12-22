CREATE TABLE `Audition` (
	`id` text PRIMARY KEY NOT NULL,
	`ensembleId` text NOT NULL,
	`songId` text,
	`title` text NOT NULL,
	`description` text,
	`scheduledAt` text,
	`location` text,
	`signupDeadline` text,
	`status` text DEFAULT 'open' NOT NULL,
	`closedAt` text,
	`createdAt` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`ensembleId`) REFERENCES `Ensemble`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`songId`) REFERENCES `Song`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `Audition_ensembleId_idx` ON `Audition` (`ensembleId`);--> statement-breakpoint
CREATE INDEX `Audition_songId_idx` ON `Audition` (`songId`);--> statement-breakpoint
CREATE TABLE `AuditionSignup` (
	`id` text PRIMARY KEY NOT NULL,
	`auditionId` text NOT NULL,
	`userId` text NOT NULL,
	`selected` integer DEFAULT false NOT NULL,
	`createdAt` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`auditionId`) REFERENCES `Audition`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `AuditionSignup_auditionId_userId_unique` ON `AuditionSignup` (`auditionId`,`userId`);--> statement-breakpoint
CREATE INDEX `AuditionSignup_userId_idx` ON `AuditionSignup` (`userId`);