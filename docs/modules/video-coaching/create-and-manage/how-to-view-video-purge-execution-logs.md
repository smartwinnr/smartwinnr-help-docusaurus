---
id: video-purge-execution-logs
title: "How to view video purge execution logs"
description: "View purge activity, filter logs by period and status, and download reports or certificates for compliance."
slug: video-purge-execution-logs
sidebar_position: 436
last_update:
  date: 2026-12-28
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [video-coaching]
draft: true
---
{/* release-draft: tag=v3.61.40 issue=10005 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10005 rev=8b7401d2c3bc */}
{/* release-update: issue=10005 summary="New article" */}

> **At a glance** - Use the execution logs page to review video purge activity, narrow results with filters, and export records for compliance. You can also generate a purging certificate PDF from the same page.

Use the video purge execution logs page to track purge activity over time. The page gives you a paginated table, status filters, and download options for audit and compliance work.

## When to use this

Use this page when you need to review purge activity or share records with others.

- Check which purge jobs ran during a specific time period.
- Filter logs by status to focus on completed or failed activity.
- Download CSV or Excel reports for offline review.
- Generate a purging certificate PDF with organization details and purge statistics.

## Steps

### 1. Open the execution logs page
Go to **Video Purge Execution Logs** from the admin menu. The page opens with a table of purge records.

![Navigate to Video Purge Execution Logs from the admin menu](<image url>)

### 2. Filter the log list
Use the **Period** filter to switch between **30D**, **90D**, and **1Y**. Use the **Status** dropdown to narrow the table to the records you want to review.

### 3. Download a report
Select **Download** to export the log data as a CSV or Excel report. The report filename includes a timestamp in your time zone.

### 4. Generate a certificate PDF
Open the hamburger menu and generate a purging certificate PDF. The PDF includes pre-filled organization data and purge statistics, and its filename includes a timestamp in your time zone.