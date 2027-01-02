---
id: 5fd6f70a23119734ee37f088
title: "How to create a module for SmartPath?"
description: >-
  To build a structured learning experience within a SmartPath, you first need
  to create the modules that will be included in it.
slug: how-to-create-a-module-for-smartpath
sidebar_position: 76
last_update:
  date: 2027-01-02
  author: Sakshi Pathak
source:
  helpscout_id: 5fd6f70a23119734ee37f088
  helpscout_url: >-
    https://help.smartwinnr.com/article/76-how-can-i-create-a-module-for-smartpath
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
  privilege: smartpaths
tags:
  - smartpath
  - admin
---

> **At a glance** - A module is the building block of a SmartPath. It holds segments - quizzes, SmartFeeds, coachings, surveys, sessions, and more - arranged in the order and rules you define.

To build a structured learning experience within a SmartPath, you first create the modules that will be included in it. A module contains **segments** of different types that learners work through.

## Segment types a module can hold

Depending on your organization's configuration, a segment can be any of:

* **SmartFeed** (content)
* **Quiz**
* **Video coaching**
* **Survey**
* **Trainer feedback**, **Manager feedback**, and **Self feedback** (when enabled for your organization)
* **Form**
* **SCORM course**
* **xAPI course**
* **Learning session** (classroom or virtual)
* **Action item**
* **Assignment**
* **Attestation**


SmartFeed, Quiz, and Assignment are always available; the rest appear based on the modules licensed for your organization.

## Steps

### 1. Create the module

Go to **EDITOR > LEARNING AND KNOWLEDGE > SmartPath > View All Modules**. This displays all modules created within your business unit.

![This will display the list of all modules that have been created within your business unit.](/img/helpscout/authored/how-to-create-a-module-for-smartpath-mycqib82.png)

Click **Create module** at the top right of the page. The **Basics** step opens.

![Basics step of a new module, showing the title, description, code, business unit, tags, cover image, and background color](/img/helpscout/authored/how-to-create-a-module-for-smartpath-mycrexim.png)

Enter the module details:

* **Title:** Give a clear, descriptive title. Required.
* **Description:** Summarize what the module covers. Learners see the title and description on the module card in each SmartPath that uses it.
* **Code:** Enter a short code, unique in your organization, to tell modules apart in lists and reports. Required; only letters, numbers, hyphens, and underscores are allowed.
* **Business Unit:** Choose the business unit the module belongs to. Required. Editors in this business unit can find the module and add it to their SmartPaths. (The label of this field can vary by organization.)
* **Tags:** Choose tags that help you find the module in lists. Optional.

Optionally, customize the module card and add a translation:

* **Cover image:** Click **Change cover** to change the image. It appears on the module card in the SmartPath timeline and in the app.
* **Background color:** Choose the color that fills the module card around the cover image in the app. A new module gets a random color.
* **Add Translation:** Click this button to add the module details in another language.

Click **Save** at the top right. Then select **Segments** under **MODULE STEPS** on the left.

### 2. Add segments to the module

In the **Segments** step, click **Add segment** at the top right. If you opened a saved module from the module list, click **Edit** first.

![Segments step of the Company Overview module, with the Add segment button at the top right](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctb2sn.png)

In the **Add a segment** window, choose the segment type, then click **Continue**. This example uses **SmartFeed**.

![Add a segment window with SmartFeed selected](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctb47b.png)

Next, choose whether to copy existing content or create new content. To copy existing content, see step 3.

To build new content, select **Create new** and open the editor. When you save in the editor, the segment is added to the module. For **SCORM course**, **xAPI course**, **Learning session**, **Assignment**, and **Attestation**, the editor opens as soon as you click **Continue**.

Each editor collects the details specific to that segment type. See:

* [How to create a SmartFeed](/modules/smartfeed/create-and-manage/how-to-create-a-smartfeed)
* [How to create a Quiz](/modules/quiz/create-and-manage/how-to-create-a-manual-quiz)
* [How to create a Survey](/modules/survey/create-and-manage/how-to-create-a-survey)
* [How to create a Video Coaching](/modules/video-coaching/assign-and-schedule/how-to-create-a-video-coaching-assignment)
* [How to add a Learning Session](/modules/smartpath/create-and-manage/how-to-add-learning-sessions-in-smartpath-module)
* [How to create an Action Item](/modules/smartpath/create-and-manage/how-to-create-an-action-item-in-the-smartpath)
* [How to create an Assignment](/modules/smartpath/create-and-manage/how-to-create-assignment-in-smartpath)

### 3. Reuse existing content as a segment (optional)

Instead of creating content from scratch, reuse something that already exists. Select **Copy an existing SmartFeed**, then click **Continue**. The name of this option matches the segment type you chose.

![Add SmartFeed window with Copy an existing SmartFeed selected](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctb52j.png)

The window lists your newest items. Select the one you want, or search for it by title. Then check the details of the copy:

* **Title of the copy:** Enter the name for the segment.
* **Points: On Completion:** Set the points for completing the segment.
* **Duration in minutes:** Set how long the segment takes.

The points fields can vary by segment type.

![Copy an existing SmartFeed window, with Product Knowledge Update selected and the title, points, and duration fields below](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctb61f.png)

Click **Add the copy**. The copy is added to the end of the module as a new segment. Changing it later does not change the original.

![Segments step showing the new Product Knowledge Update segment at the end of the module](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctb6xk.png)

### 4. Reorder segments

Add as many segments as you need, then arrange them. Drag a segment by the handle on its left and drop it where you want it. The new order is saved automatically.

![Segments step with the drag handle highlighted on the left of a segment](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctu355.png)

If your segments have unlock rules, check them after you reorder. A rule can wait only on a segment that comes earlier in the module.

### 5. Unlock rules - control access to segments

You can control when each segment opens with **unlock rules**. A segment can open after learners complete an earlier segment, after they reach a score, or some days after enrollment. The first segment can only open some days after enrollment, because no segment comes before it.

Open the menu on the right of the segment, then click **Unlock rules**.

![Segment menu showing Open the editor, Unlock rules, and Remove segment](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctu46m.png)

In the **Unlock rules** window, click **Add a rule**. Then choose the type of rule:

* **After completing:** Select an earlier segment. Learners can open this segment only after they complete the selected one.

![Unlock rules window with an After completing rule](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctu568.png)

* **After scoring:** Select an earlier segment. Then set the **Score** to **above**, **exactly**, or **below**, and enter a percentage. For example, open this segment only when the quiz score is above 85%.

![Unlock rules window with an After scoring rule set to above 85%](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctu67y.png)

* **Some days after enrollment:** Enter the number of days after enrollment, and the hour and minute when the segment opens. The hour uses the 24-hour format.

![Unlock rules window with a Some days after enrollment rule set to 1 day at 9:30](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctu807.png)

To combine rules, click **Add a rule** again and choose **And** or **Or**. To remove a rule, click the **X** beside it.

Click **Save rules** when you finish. The rule then appears on the segment.

![Segments step showing a segment that opens when Company Overview Quiz is completed](/img/helpscout/authored/how-to-create-a-module-for-smartpath-myctu8yh.png)

A SmartPath that adds this module starts with these rules. You can change them for that SmartPath in its **Path** step.

Your module is now ready to be added to a SmartPath - see [How to create a SmartPath](./how-to-create-a-smartpath.md) 
