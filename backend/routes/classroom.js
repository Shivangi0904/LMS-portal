const fs = require('fs');
const multer = require('multer');
const csv = require('csv-parser');
const express = require('express');
const { authMiddleware, facultyMiddleware } = require('../middleware/auth');
const Classroom = require('../models/Classroom');
const User = require('../models/User');

const router = express.Router();
const upload = multer({ dest: 'uploads/' });

// Faculty: Create classroom
router.post('/create', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const { name } = req.body;
    const joinCode = Math.random().toString(36).substring(2, 8).toUpperCase();
    
    const classroom = new Classroom({
      name,
      joinCode,
      faculty: req.user.id,
      students: []
    });

    await classroom.save();
    res.json(classroom);
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

// Student: Join classroom
router.post('/join', authMiddleware, async (req, res) => {
  try {
    const { joinCode } = req.body;
    
    const classroom = await Classroom.findOne({ joinCode });
    if (!classroom) {
      return res.status(404).json({ message: 'Classroom not found' });
    }

    if (classroom.students.includes(req.user.id)) {
      return res.status(400).json({ message: 'Already enrolled in this classroom' });
    }

    classroom.students.push(req.user.id);
    await classroom.save();
    
    res.json(classroom);
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

// Get all classrooms for a user
router.get('/', authMiddleware, async (req, res) => {
  try {
    let classrooms;
    if (req.user.role === 'faculty') {
      classrooms = await Classroom.find({ faculty: req.user.id }).populate('faculty', 'name');
    } else {
      classrooms = await Classroom.find({ students: req.user.id }).populate('faculty', 'name');
    }
    res.json(classrooms);
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

// Get classroom by id
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const classroom = await Classroom.findById(req.params.id)
      .populate('faculty', 'name email')
      .populate('students', 'name email');
    
    if (!classroom) {
      return res.status(404).json({ message: 'Classroom not found' });
    }
    
    res.json(classroom);
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

// Faculty: Upload enrolled roster CSV
router.post('/:id/roster/upload', authMiddleware, facultyMiddleware, upload.single('rosterCsv'), async (req, res) => {
  try {
    const classroom = await Classroom.findById(req.params.id);
    if (!classroom || classroom.faculty.toString() !== req.user.id) {
      if (req.file) fs.unlinkSync(req.file.path);
      return res.status(403).json({ message: 'Not authorized' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'Please upload a CSV file' });
    }

    const results = [];
    fs.createReadStream(req.file.path)
      .pipe(csv())
      .on('data', (data) => {
        // Auto-map common headers
        const nameKey = Object.keys(data).find(k => k.trim().toLowerCase().includes('name'));
        const rollKey = Object.keys(data).find(k => k.trim().toLowerCase().includes('roll'));
        const emailKey = Object.keys(data).find(k => k.trim().toLowerCase().includes('email'));
        
        if (nameKey && rollKey && data[nameKey] && data[rollKey]) {
          results.push({
            name: data[nameKey].trim(),
            rollNumber: data[rollKey].trim(),
            email: emailKey ? data[emailKey].trim() : undefined
          });
        }
      })
      .on('end', async () => {
        try { if (req.file) fs.unlinkSync(req.file.path); } catch (e) {} // Cleanup safely

        const currentRoster = classroom.enrolledRoster || [];
        const currentRolls = currentRoster.map(r => r.rollNumber);
        
        const newEntries = results.filter(r => !currentRolls.includes(r.rollNumber));
        
        classroom.enrolledRoster = [...currentRoster, ...newEntries];
        await classroom.save();

        res.json({ 
          message: 'Roster updated successfully', 
          added: newEntries.length, 
          total: classroom.enrolledRoster.length, 
          roster: classroom.enrolledRoster 
        });
      })
      .on('error', (error) => {
        console.error(error);
        try { if (req.file) fs.unlinkSync(req.file.path); } catch (e) {}
        res.status(500).json({ message: 'Error parsing CSV file: ' + error.message });
      });

  } catch (err) {
    console.error(err);
    try { if (req.file) fs.unlinkSync(req.file.path); } catch (e) {}
    res.status(500).json({ message: err.message || 'Server error during upload' });
  }
});

module.exports = router;
