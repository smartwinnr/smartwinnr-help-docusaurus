---
id: configure-survey-and-smartfeed-lifecycle-stages
title: "How to configure survey and SmartFeed lifecycle stages"
description: "Set review stages for surveys and SmartFeeds, then track versions as content moves through review and publishing."
slug: configure-survey-and-smartfeed-lifecycle-stages
sidebar_position: 426
last_update:
  date: 2026-12-19
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [video-coaching, settings, admin]
draft: true
---
{/* release-draft: tag=v3.61.24 issue=10147 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10147 rev=ed357aaa8c97 */}
{/* release-update: issue=10147 summary="New article" */}

> **At a glance** - Use lifecycle stages to review surveys and SmartFeeds before they reach participants. You can also track version history as content changes.

Surveys and SmartFeeds can follow a review lifecycle before they are released. You can define the stages, move content through review, and keep a version history for each change. If no lifecycle is configured, content publishes immediately.

## When to use this

Use lifecycle stages when you want content to pass through review before anyone sees it.

- You need a review step before publishing a survey or SmartFeed.
- You want to track what changed across versions.
- You want scheduled participants and audiences to receive content only after release.
- You want a record of the version that was current when a SmartFeed view was logged.

## Steps

### 1. Open lifecycle settings
Go to **Company Settings > Lifecycle Stages** and choose **Surveys** or **SmartFeed**.

From there, you can set the stages you want for that content type.

### 2. Save the stages you want
Choose the stages that fit your review process, then save them.

Content can move through **Draft**, **In Review**, **Approved**, **Published**, and **Archived**.

### 3. Review content from the menu
Open a survey or SmartFeed and use the hamburger menu on the view page.

The **Lifecycle** item shows the current stage and the available actions, such as **Submit for review**, **Approve**, **Publish**, and **Archive**.

### 4. Check version history for surveys
Open **Version History** from the same menu on a survey.

You can see every version, the change summary, and who was assigned each version.

## Things to know

:::note
A survey or SmartFeed that is not released stays scheduled until it is published.
:::

:::note
A draft survey cannot be opened through its QR code.
:::

:::note
SmartFeed readers always see the latest version. The version recorded on a view is the one current at that moment.
:::

:::note
If you do not see lifecycle options, contact SmartWinnr support.
:::