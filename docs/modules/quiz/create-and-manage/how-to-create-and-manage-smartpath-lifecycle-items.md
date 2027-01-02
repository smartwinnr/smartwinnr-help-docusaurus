---
id: how-to-create-and-manage-smartpath-lifecycle-items
title: "How to create and manage SmartPath lifecycle items"
description: "Set up lifecycle stages for SmartPath assignments and attestations, then submit, approve, and track versions."
slug: how-to-create-and-manage-smartpath-lifecycle-items
sidebar_position: 316
last_update:
  date: 2026-12-16
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [quiz, smartpath, settings, admin]
draft: true
---
{/* release-draft: tag=v3.61.21 issue=10138 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10138 rev=c307659e41b2 */}
{/* release-update: issue=10138 summary="New article" */}

> **At a glance** - You can route SmartPath assignments and attestations through review stages before learners see them. You can also track each saved version and see which version a learner received or signed.

SmartPath assignments and attestations can follow a review lifecycle before they are released. You can set up the stages for your organization, submit items for review, approve them, and track version history after changes. Once an item is published, you can add it to a SmartPath.

## When to use this

Use this when you need review and approval for SmartPath content before learners see it.

- You want assignments or attestations checked before release.
- You need to see which wording a learner signed.
- You need a record of each saved version.
- You want to know whether an item is ready to add to a SmartPath.

## Steps

### 1. Set up lifecycle stages
Open **Company Settings** and go to **Lifecycle Stages**. Choose **SmartPath Attestations** or **SmartPath Assignments**, then create a new lifecycle and add the stages you want to use.

Add approvers in the **Settings** for the **In Review** stage, then select **Save lifecycle**.

![Choose SmartPath Attestations or SmartPath Assignments in Company Settings > Lifecycle Stages](/img/helpscout/authored/smartpath-lifecycle-stages.png)

### 2. Submit an item for review
Open the assignment or attestation from **SmartPaths > Modules**. Select **Lifecycle**, then choose **Submit for In Review**.

The item moves into review, and its current stage appears on the module page and the item page.

![Open an assignment or attestation from SmartPaths > Modules and select Lifecycle](/img/helpscout/authored/smartpath-submit-for-review.png)

### 3. Approve the item
Open the item’s **Lifecycle** view to review its history. From there, approve the item to move it forward in the lifecycle.

Each saved change creates a new version, such as **v1.0**, **v1.1**, or **v2.0**. The **Lifecycle** button shows the review history for the item.

![Lifecycle button opens the review history for the item](/img/helpscout/authored/smartpath-lifecycle-history.png)

### 4. Publish the item
When the item reaches **Published**, you can add it to a SmartPath. If an item is not released, you cannot add it to a SmartPath or use it to update one.

If more than one item is unreleased, the message lists each one.

### 5. Check learner versions
Open the SmartPath analytics, then open the attestation **Signatures** screen or the assignment **Participants** list. Use the **Version** column to see which version each learner signed or received.

![The Version column shows which version each learner signed or received](/img/helpscout/authored/smartpath-version-column.png)

## Things to know

:::note
If your organization does not use lifecycle stages, SmartPath assignments and attestations work as usual.
:::

:::note
Only the person who created an assignment or attestation can move it through the lifecycle.
:::

:::note
If you change an attestation or assignment after learners have signed or received it, new learners use the updated wording. Existing signatures stay tied to the version they signed.
:::

:::note
A SmartPath’s own copy does not go through the lifecycle.
:::

:::note
If the lifecycle option is missing, contact SmartWinnr support.
:::