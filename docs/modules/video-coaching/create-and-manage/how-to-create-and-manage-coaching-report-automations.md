---
id: how-to-create-and-manage-coaching-report-automations
title: "How to create and manage coaching report automations"
description: "Choose the date filter and duration settings that control how coaching report automations run."
slug: how-to-create-and-manage-coaching-report-automations
sidebar_position: 416
last_update:
  date: 2026-12-11
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [video-coaching]
draft: true
---
{/* release-draft: tag=v3.61.00 issue=10107 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10107 rev=13b6edc52d50 */}
{/* release-update: issue=10107 summary="New article" */}

> **At a glance** - Coaching report automations let you choose which date field to filter and how far back each run should look. You can also exclude demo users from coaching reports.

Use coaching report automations when you want reports to follow a specific date field or run from a fixed start date through today. You can set these options while creating, editing, or viewing a coaching report automation.

## When to use this

Use these settings when you need a coaching report to:

- Filter coaching instances by the date they were created.
- Filter coaching instances by the date they were last modified.
- Filter coaching instances by the date they were completed.
- Run from a chosen start date through the current day each time.

## Steps

### 1. Open the coaching report automation
Go to the coaching report automation you want to create, edit, or review. The same settings appear on the create, edit, and view pages.

### 2. Choose a filter type
Use **Filter Type** to choose which date field controls the report filter. Select **Created On**, **Modified On**, or **Completed On**.

New automations default to **Created On**. Existing automations keep their current filter behavior.

### 3. Set the duration
Use the duration setting to choose how the report should calculate its date range. Select **Custom Start Date** when you want the report to begin on a fixed date.

### 4. Pick the start date
Choose a start date from the calendar picker. The report uses that date as the beginning of the range and uses today as the end date each time it runs.

### 5. Review the output settings
When you use **Custom Start Date**, **Output Type** and **Output Frequency** do not apply. Review the rest of the automation settings before you save or view the report.

### 6. Decide whether to exclude demo users
Use **Exclude Demo Users** to leave demo users out of coaching reports. This option applies only to coaching reports.

## Things to know

:::note
If you do not see one of these options, contact SmartWinnr support.
:::

:::caution
Reports that use **Custom Start Date** always run through today. Choose the start date carefully.
:::